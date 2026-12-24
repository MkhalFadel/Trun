#!/usr/bin/env -S node --

const { program } = require('commander');
const packageJson = require('../package.json');
const validateCommand = require('./commands/validate');
const doctorCommand = require('./commands/doctor');
const graphCommand = require('./commands/graph');
const initCommand = require('./commands/init');
const listCommand = require('./commands/list');
const showCommand = require('./commands/show');
const createCommand = require('./commands/create');
const deleteCommand = require('./commands/delete');
const runCommand = require('./commands/run');
const historyCommand = require('./commands/history');
const statusCommand = require('./commands/status');
const cleanCommand = require('./commands/clean');

program
   .name('trun')
   .description('A developer-focused workflow automation CLI.')
   .version(packageJson.version, '-v, --version')
   .showHelpAfterError();

program
   .command('init')
   .description('Initialize Trun in the current directory.')
   .action(initCommand);

program
   .command('validate')
   .description('Validate the Trun configuration file.')
   .action(validateCommand);

program
   .command('doctor')
   .description('Run read-only diagnostics for the current Trun project.')
   .action(doctorCommand);

program
   .command('graph')
   .description('Display the workflow task dependencies.')
   .action(graphCommand);

program
   .command('list')
   .description('List all configured tasks.')
   .action(listCommand);

program
   .command('show <task>')
   .description('Display the configuration of a specific task.')
   .action(showCommand);

program
   .command('create <task>')
   .description('Create a new task interactively.')
   .action(createCommand);

program
   .command('delete <task>')
   .description('Delete a configured task.')
   .action(deleteCommand);

program
   .command('run [task]')
   .description('Run all configured tasks or a task with its dependencies.')
   .option('--dry-run', 'Display the execution plan without running tasks.')
   .option('--watch', 'Re-run the workflow when project files change.')
   .option('--only-failed', 'Run failed tasks from the latest execution.')
   .option('--tag <tag>', 'Run tasks with the specified tag and their dependencies.')
   .option('--env-file <path>', 'Load environment variables from a file.')
   .option('--verbose', 'Display detailed task execution information.')
   .option('--continue-on-error', 'Continue independent tasks after a failure.')
   .option('--max-parallel <number>', 'Set the maximum number of parallel tasks.', value => {
      const maxParallel = Number(value);

      if (!Number.isInteger(maxParallel) || maxParallel <= 0) {
         throw new Error('max-parallel must be a positive integer.');
      }

      return maxParallel;
   })
   .option('--timeout <milliseconds>', 'Set the default task timeout in milliseconds.', value => {
      const timeout = Number(value);

      if (!Number.isInteger(timeout) || timeout <= 0) {
         throw new Error('Timeout must be a positive integer.');
      }

      return timeout;
   })
   .action(runCommand);

program
   .command('history [id]')
   .description('Display recent workflow executions.')
   .option('--failed', 'Show only failed executions.')
   .option('--success', 'Show only successful executions.')
   .option('--limit <number>', 'Show only the latest N executions.', value => {
      const limit = Number(value);

      if (!Number.isInteger(limit) || limit <= 0) {
         throw new Error('Limit must be a positive integer.');
      }

      return limit;
   }, 10)
   .action(historyCommand);

program
   .command('status')
   .description('Display the most recent workflow execution.')
   .action(statusCommand);

program
   .command('clean')
   .description('Clear execution history.')
   .option('--force', 'Clear history without confirmation.')
   .action(options => cleanCommand(options));

program.parse(process.argv);
