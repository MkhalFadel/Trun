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

async function runCommand(taskName, options = {}) {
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
         return;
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
         return;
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
         return;
      }

      console.log('\nWorkflow completed successfully.');
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
   }
}

module.exports = runCommand;
