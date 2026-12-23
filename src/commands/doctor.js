const fs = require('fs');
const path = require('path');
const {
   findConfigFile,
   loadConfigFile
} = require('../config/configLoader');
const {
   validateConfigSchema,
   validateTaskWorkingDirectories
} = require('../config/configValidator');
const { validateDependencies } = require('../core/dependencyValidator');
const { loadExecutionHistory } = require('../storage/historyStore');

function getEnvironmentValue(environment, name, platform) {
   if (platform !== 'win32') {
      return environment[name];
   }

   const targetName = name.toLowerCase();
   const matchingEntry = Object.entries(environment)
      .reverse()
      .find(([key]) => key.toLowerCase() === targetName);

   return matchingEntry?.[1];
}

function isPathLike(command, platform) {
   if (command.includes('/')) {
      return true;
   }

   if (platform === 'win32') {
      return command.includes('\\') || /^[a-zA-Z]:/.test(command);
   }

   return false;
}

function getCommandCandidates(command, platform, environment) {
   if (platform !== 'win32') {
      return [command];
   }

   if (path.win32.extname(command)) {
      return [command];
   }

   const pathExtensions = getEnvironmentValue(
      environment,
      'PATHEXT',
      platform
   ) ?? '.COM;.EXE;.BAT;.CMD';

   return [
      command,
      ...pathExtensions
         .split(';')
         .filter(Boolean)
         .map(extension => `${command}${extension}`)
   ];
}

function inspectExecutable(candidate, platform) {
   try {
      const stats = fs.statSync(candidate);

      if (!stats.isFile()) {
         return null;
      }

      if (platform === 'win32') {
         fs.accessSync(candidate, fs.constants.F_OK);

         if (/\.(bat|cmd)$/i.test(candidate)) {
            return {
               status: 'warn',
               path: candidate,
               message: `Found "${candidate}", but batch files may require a shell; Trun launches commands without one.`
            };
         }
      } else {
         fs.accessSync(candidate, fs.constants.X_OK);
      }

      return {
         status: 'pass',
         path: candidate,
         message: `Found executable at "${candidate}".`
      };
   } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
         return null;
      }

      return {
         status: 'warn',
         path: candidate,
         message: `Could not verify "${candidate}": ${error.message}`
      };
   }
}

function findExecutable(command, workingDirectory, environment, platform = process.platform) {
   const commandCandidates = getCommandCandidates(
      command,
      platform,
      environment
   );

   if (isPathLike(command, platform)) {
      let uncertainResult;

      for (const candidateName of commandCandidates) {
         const candidate = path.resolve(workingDirectory, candidateName);
         const result = inspectExecutable(candidate, platform);

         if (result?.status === 'pass') {
            return result;
         }

         if (result) {
            uncertainResult = result;
         }
      }

      return uncertainResult ?? {
         status: 'fail',
         message: `Executable "${command}" was not found from "${workingDirectory}".`
      };
   }

   const pathValue = getEnvironmentValue(environment, 'PATH', platform);

   if (pathValue === undefined) {
      return {
         status: 'warn',
         message: `PATH is unavailable; could not verify executable "${command}".`
      };
   }

   const delimiter = platform === 'win32' ? ';' : path.delimiter;
   const pathEntries = pathValue.split(delimiter);
   let uncertainResult;

   for (const entry of pathEntries) {
      const directory = entry
         ? path.resolve(workingDirectory, entry)
         : workingDirectory;

      for (const candidateName of commandCandidates) {
         const candidate = path.join(directory, candidateName);
         const result = inspectExecutable(candidate, platform);

         if (result?.status === 'pass') {
            return result;
         }

         if (result) {
            uncertainResult = result;
         }
      }
   }

   return uncertainResult ?? {
      status: 'fail',
      message: `Executable "${command}" was not found on PATH.`
   };
}

function getTaskWorkingDirectory(task, configDirectory) {
   return task.cwd === undefined
      ? process.cwd()
      : path.resolve(configDirectory, task.cwd);
}

function checkTaskExecutable(task, workflowEnv, configDirectory, platform = process.platform) {
   const environment = {
      ...process.env,
      ...workflowEnv,
      ...task.env
   };
   const workingDirectory = getTaskWorkingDirectory(task, configDirectory);

   return findExecutable(
      task.command,
      workingDirectory,
      environment,
      platform
   );
}

function report(results, status, label, message) {
   results.push({ status, label, message });
   console.log(`${status.toUpperCase()} ${label}: ${message}`);
}

function doctorCommand() {
   const results = [];
   let configPath;
   let rawConfig;
   let config;

   try {
      configPath = findConfigFile();

      if (!configPath) {
         report(
            results,
            'fail',
            'Configuration discovery',
            'No trun.yml or trun.yaml file was found in the current directory.'
         );
      } else {
         report(results, 'pass', 'Configuration discovery', `Found "${configPath}".`);
      }
   } catch (error) {
      report(results, 'fail', 'Configuration discovery', error.message);
   }

   if (configPath) {
      try {
         rawConfig = loadConfigFile(configPath);
         report(results, 'pass', 'Configuration loading', 'Configuration file loaded.');
      } catch (error) {
         report(results, 'fail', 'Configuration loading', error.message);
      }
   } else {
      report(
         results,
         'warn',
         'Configuration loading',
         'Skipped because no configuration file was discovered.'
      );
   }

   if (rawConfig !== undefined) {
      try {
         config = validateConfigSchema(rawConfig);
         report(results, 'pass', 'Configuration schema', 'Configuration schema is valid.');
      } catch (error) {
         report(results, 'fail', 'Configuration schema', error.message);
      }
   } else {
      report(
         results,
         'warn',
         'Configuration schema',
         'Skipped because the configuration could not be loaded.'
      );
   }

   if (config) {
      try {
         validateTaskWorkingDirectories(config, path.dirname(configPath));
         report(
            results,
            'pass',
            'Task working directories',
            'All configured task working directories exist and are directories.'
         );
      } catch (error) {
         report(results, 'fail', 'Task working directories', error.message);
      }

      try {
         validateDependencies(config.tasks);
         report(results, 'pass', 'Dependencies', 'All task dependencies are valid.');
      } catch (error) {
         report(results, 'fail', 'Dependencies', error.message);
      }

      const tasks = Object.entries(config.tasks);

      if (tasks.length === 0) {
         report(results, 'pass', 'Task executables', 'No task commands are configured.');
      } else {
         for (const [taskName, task] of tasks) {
            const executable = checkTaskExecutable(
               task,
               config.env,
               path.dirname(configPath)
            );

            report(
               results,
               executable.status,
               `Task "${taskName}" executable`,
               executable.message
            );
         }
      }
   } else {
      report(
         results,
         'warn',
         'Task working directories',
         'Skipped because the configuration schema is invalid or unavailable.'
      );
      report(
         results,
         'warn',
         'Dependencies',
         'Skipped because the configuration schema is invalid or unavailable.'
      );
      report(
         results,
         'warn',
         'Task executables',
         'Skipped because the configuration schema is invalid or unavailable.'
      );
   }

   try {
      const history = loadExecutionHistory();

      if (history.length === 0) {
         report(
            results,
            'warn',
            'Execution history',
            'No execution history exists yet.'
         );
      } else {
         report(
            results,
            'pass',
            'Execution history',
            `History is readable and valid (${history.length} execution${history.length === 1 ? '' : 's'}).`
         );
      }
   } catch (error) {
      report(results, 'fail', 'Execution history', error.message);
   }

   const counts = results.reduce((summary, result) => {
      summary[result.status]++;
      return summary;
   }, { pass: 0, warn: 0, fail: 0 });

   console.log(
      `\nSummary: ${counts.pass} PASS, ${counts.warn} WARN, ${counts.fail} FAIL.`
   );
   process.exitCode = counts.fail > 0 ? 1 : 0;
}

module.exports = doctorCommand;
module.exports.findExecutable = findExecutable;
module.exports.checkTaskExecutable = checkTaskExecutable;
