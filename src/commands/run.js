const fs = require('fs');
const path = require('path');
const { findConfigFile, loadConfigFile } = require('../config/configLoader');
const { validateConfig } = require('../config/configValidator');
const { loadEnvFile } = require('../config/envFileLoader');
const { runWorkflow } = require('../core/workflowRunner');
const { createExecutionPlan } = require('../core/workflowPlanner');
const { selectTaskWithDependencies } = require('../core/dependencyResolver');
const {
   loadExecutionHistory,
   saveExecution
} = require('../storage/historyStore');

const ignoredWatchDirectories = new Set(['.git', 'node_modules', '.trun']);
const watchDebounceMilliseconds = 200;

function shouldIgnoreWatchPath(relativePath) {
   return relativePath
      .split(/[\\/]+/)
      .some(directory => ignoredWatchDirectories.has(directory));
}

function isWithinDirectory(directory, filePath) {
   const relativePath = path.relative(directory, filePath);

   return relativePath === '' ||
      (!relativePath.startsWith(`..${path.sep}`) &&
       relativePath !== '..' &&
       !path.isAbsolute(relativePath));
}

function watchDirectories(projectDirectory, envFilePath, onChange, onError) {
   const watchers = new Map();
   let closed = false;

   function getDirectories() {
      const directories = new Set();

      function visit(directory) {
         if (closed || directories.has(directory)) {
            return;
         }

         directories.add(directory);

         let entries;

         try {
            entries = fs.readdirSync(directory, { withFileTypes: true });
         } catch (error) {
            if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
               return;
            }

            throw error;
         }

         for (const entry of entries) {
            if (
               entry.isDirectory() &&
               !ignoredWatchDirectories.has(entry.name)
            ) {
               visit(path.join(directory, entry.name));
            }
         }
      }

      visit(projectDirectory);

      if (envFilePath) {
         const envDirectory = path.dirname(envFilePath);
         const stats = fs.statSync(envDirectory);

         if (!stats.isDirectory()) {
            throw new Error(`Env file parent "${envDirectory}" is not a directory.`);
         }

         directories.add(envDirectory);
      }

      return directories;
   }

   function close() {
      if (closed) {
         return;
      }

      closed = true;

      for (const watcher of watchers.values()) {
         watcher.close();
      }

      watchers.clear();
   }

   function synchronize() {
      const directories = getDirectories();

      for (const [directory, watcher] of watchers) {
         if (!directories.has(directory)) {
            watcher.close();
            watchers.delete(directory);
         }
      }

      for (const directory of directories) {
         if (watchers.has(directory)) {
            continue;
         }

         const watcher = fs.watch(directory, (eventType, filename) => {
            if (closed) {
               return;
            }

            const name = filename === null ? null : filename.toString();
            const changedPath = name === null
               ? null
               : path.resolve(directory, name);
            const relativePath = changedPath === null
               ? ''
               : path.relative(projectDirectory, changedPath);
            const projectChange = isWithinDirectory(
               projectDirectory,
               directory
            ) && (
               name === null ||
               !shouldIgnoreWatchPath(relativePath)
            );
            const envFileChange = envFilePath !== null &&
               directory === path.dirname(envFilePath) &&
               (
                  name === null ||
                  changedPath === envFilePath
               );

            if (projectChange || envFileChange) {
               const displayPath = name === null
                  ? '(unknown path)'
                  : projectChange
                     ? relativePath || '.'
                     : envFilePath;

               onChange({
                  eventType,
                  path: displayPath
               });
            }

            if (eventType === 'rename') {
               try {
                  synchronize();
               } catch (error) {
                  onError(error);
               }
            }
         });

         watcher.on('error', onError);
         watchers.set(directory, watcher);
      }
   }

   try {
      synchronize();
   } catch (error) {
      close();
      throw error;
   }

   return close;
}

async function runOnce(taskName, options = {}) {
   try {
      if (taskName && options.onlyFailed) {
         throw new Error('Cannot combine --only-failed with a task name.');
      }

      if (options.tag !== undefined && taskName) {
         throw new Error('Cannot combine --tag with a task name.');
      }

      if (options.tag !== undefined && options.onlyFailed) {
         throw new Error('Cannot combine --tag with --only-failed.');
      }

      const configPath = findConfigFile();

      if (!configPath) {
         throw new Error('No configuration file found. Run "trun init" to create one.');
      }

      const rawConfig = loadConfigFile(configPath);
      const configDirectory = path.dirname(configPath);
      const config = validateConfig(rawConfig, configDirectory);
      const envFileVariables = options.envFile === undefined
         ? undefined
         : loadEnvFile(options.envFile);
      const workflowEnv = envFileVariables === undefined
         ? config.env
         : { ...envFileVariables, ...config.env };
      const maxParallel = options.maxParallel ?? config.settings.maxParallel;

      let workflowTasks;

      if (options.onlyFailed) {
         const history = loadExecutionHistory();

         if (history.length === 0) {
            throw new Error(
               'No previous execution found in history. Run a workflow before using --only-failed.'
            );
         }

         const failedTaskNames = history[history.length - 1].tasks
            .filter(task => task.status === 'failed')
            .map(task => task.name);

         if (failedTaskNames.length === 0) {
            throw new Error('The latest execution has no failed tasks to rerun.');
         }

         const selectedTaskNames = new Set();

         for (const failedTaskName of failedTaskNames) {
            const selectedTasks = selectTaskWithDependencies(
               config.tasks,
               failedTaskName
            );

            for (const selectedTaskName of Object.keys(selectedTasks)) {
               selectedTaskNames.add(selectedTaskName);
            }
         }

         workflowTasks = Object.fromEntries(
            Object.entries(config.tasks).filter(([name]) =>
               selectedTaskNames.has(name)
            )
         );
      } else if (options.tag !== undefined) {
         const taggedTaskNames = Object.entries(config.tasks)
            .filter(([, task]) => task.tags.includes(options.tag))
            .map(([name]) => name);

         if (taggedTaskNames.length === 0) {
            throw new Error(`No tasks found with tag "${options.tag}".`);
         }

         const selectedTaskNames = new Set();

         for (const taggedTaskName of taggedTaskNames) {
            const selectedTasks = selectTaskWithDependencies(
               config.tasks,
               taggedTaskName
            );

            for (const selectedTaskName of Object.keys(selectedTasks)) {
               selectedTaskNames.add(selectedTaskName);
            }
         }

         workflowTasks = Object.fromEntries(
            Object.entries(config.tasks).filter(([name]) =>
               selectedTaskNames.has(name)
            )
         );
      } else {
         workflowTasks = taskName
            ? selectTaskWithDependencies(config.tasks, taskName)
            : config.tasks;
      }

      const taskNames = Object.keys(workflowTasks);

      if (taskNames.length === 0) {
         console.log('No tasks configured. Add tasks to your trun.yml file.');
         process.exitCode = 0;
         return true;
      }

      if (options.dryRun) {
         const plan = createExecutionPlan(
            workflowTasks,
            maxParallel
         );

         console.log(`Execution plan (${taskNames.length} tasks):\n`);

         for (let i = 0; i < plan.length; i++) {
            console.log(`Group ${i + 1}:`);

            for (const taskName of plan[i]) {
               const task = workflowTasks[taskName];
               const command = [task.command, ...task.args].join(' ');

               console.log(`  ${taskName}: ${command}`);
            }

            console.log();
         }

         console.log('Dry run completed. No commands were executed.');
         process.exitCode = 0;
         return true;
      }

      console.log(`Starting workflow (${taskNames.length} tasks)...`);

      const startedAt = new Date();
      const startTime = Date.now();

      const result = await runWorkflow(workflowTasks, config.settings, {
         verbose: options.verbose,
         continueOnError: options.continueOnError,
         timeout: options.timeout,
         maxParallel,
         env: workflowEnv,
         configDirectory
      });

      const tasks = [
         ...result.results.map(task => ({
            name: task.taskName,
            status: task.success ? 'success' : 'failed',
            ...(task.duration === undefined ? {} : { duration: task.duration }),
            attempts: task.attempts ?? 1,
            ...(task.error ? { error: task.error } : {})
         })),
         ...result.skipped.map(taskName => ({
            name: taskName,
            status: 'skipped',
            duration: 0,
            attempts: 0
         }))
      ];

      saveExecution({
         startedAt: startedAt.toISOString(),
         duration: Date.now() - startTime,
         success: result.success,
         tasks
      });

      const successful = result.results.filter(task => task.success).length;
      const failed = result.results.filter(task => !task.success).length;
      const skipped = result.skipped.length;

      console.log('\nWorkflow summary:');
      console.log(`Successful: ${successful}`);
      console.log(`Failed: ${failed}`);
      console.log(`Skipped: ${skipped}`);

      if (!result.success) {
         console.error('\nWorkflow failed.');
         process.exitCode = 1;
         return false;
      }

      console.log('\nWorkflow completed successfully.');
      process.exitCode = 0;
      return true;
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
      return false;
   }
}

function watchWorkflow(taskName, options) {
   return new Promise(resolve => {
      const projectDirectory = process.cwd();
      const envFilePath = options.envFile === undefined
         ? null
         : path.resolve(projectDirectory, options.envFile);
      const pendingChanges = new Set();
      const queuedChanges = new Set();
      let closeWatchers = () => {};
      let debounceTimer;
      let running = false;
      let stopping = false;
      let stopped = false;
      let stopExitCode = 0;

      function finalize() {
         if (!stopping || running || stopped) {
            return;
         }

         stopped = true;
         closeWatchers();
         process.removeListener('SIGINT', onSignal);
         process.removeListener('SIGTERM', onSignal);
         process.exitCode = stopExitCode;
         resolve();
      }

      function stop(exitCode) {
         if (stopping) {
            return;
         }

         stopping = true;
         stopExitCode = exitCode;
         clearTimeout(debounceTimer);
         pendingChanges.clear();
         queuedChanges.clear();
         closeWatchers();
         finalize();
      }

      function onSignal(signal) {
         console.log(`\nReceived ${signal}; stopping watch mode.`);
         stop(signal === 'SIGINT' ? 130 : 143);
      }

      async function execute(changes, initial = false) {
         if (stopping) {
            finalize();
            return;
         }

         running = true;

         if (!initial) {
            console.log(`\nChange detected: ${changes.join(', ')}`);
         }

         await runOnce(taskName, options);
         running = false;

         if (stopping) {
            finalize();
            return;
         }

         if (queuedChanges.size > 0) {
            const changesToRun = [...queuedChanges];
            queuedChanges.clear();
            void execute(changesToRun);
         }
      }

      function onChange(change) {
         if (stopping) {
            return;
         }

         pendingChanges.add(`${change.eventType}: ${change.path}`);
         clearTimeout(debounceTimer);
         debounceTimer = setTimeout(() => {
            debounceTimer = undefined;

            if (stopping) {
               return;
            }

            const changes = [...pendingChanges];

            if (running) {
               console.log(
                  `Change queued while workflow is running: ${changes.join(', ')}`
               );
            }

            for (const changeDescription of changes) {
               queuedChanges.add(changeDescription);
            }

            pendingChanges.clear();

            if (!running && queuedChanges.size > 0) {
               const changesToRun = [...queuedChanges];
               queuedChanges.clear();
               void execute(changesToRun);
            }
         }, watchDebounceMilliseconds);
      }

      function onWatcherError(error) {
         console.error(`Watch error: ${error.message}`);
         stop(1);
      }

      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);

      try {
         closeWatchers = watchDirectories(
            projectDirectory,
            envFilePath,
            onChange,
            onWatcherError
         );
      } catch (error) {
         console.error(`Watch error: ${error.message}`);
         stop(1);
         return;
      }

      console.log(
         `Watching "${projectDirectory}" for changes. Press Ctrl-C to stop.`
      );
      void execute([], true);
   });
}

async function runCommand(taskName, options = {}) {
   if (!options.watch) {
      return runOnce(taskName, options);
   }

   if (options.dryRun) {
      console.error('Error: Cannot combine --watch with --dry-run.');
      process.exitCode = 1;
      return false;
   }

   return watchWorkflow(taskName, options);
}

module.exports = runCommand;
module.exports.shouldIgnoreWatchPath = shouldIgnoreWatchPath;
