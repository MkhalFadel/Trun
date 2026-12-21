const { loadExecutionHistory } = require('../storage/historyStore');
const { formatDateTime, formatDuration } = require('./historyFormatters');

function formatTaskSummary(tasks) {
   if (tasks.length === 0) {
      return 'None';
   }

   return tasks.map(task => `${task.name} (${task.status})`).join(', ');
}

function displayExecutionDetails(execution) {
   console.log(`Execution: ${execution.id}`);
   console.log(`  Date: ${formatDateTime(execution.startedAt)}`);
   console.log(`  Duration: ${formatDuration(execution.duration)}`);
   console.log(`  Status: ${execution.success ? 'Success' : 'Failed'}`);

   if (execution.tasks.length === 0) {
      console.log('  Tasks: None');
      return;
   }

   console.log('  Tasks:');

   for (const task of execution.tasks) {
      console.log(`    ${task.name}`);
      console.log(`      Status: ${task.status}`);
      console.log(`      Duration: ${
         task.duration === undefined ? 'Not recorded' : formatDuration(task.duration)
      }`);
      console.log(`      Attempts: ${
         task.attempts === undefined ? 'Not recorded' : task.attempts
      }`);

      if (task.error !== undefined) {
         console.log(`      Error: ${task.error}`);
      }
   }
}

function historyCommand(executionId, options = {}) {
   try {
      if (options.failed && options.success) {
         throw new Error('Cannot combine --success with --failed.');
      }

      if (executionId && options.failed) {
         throw new Error('Cannot combine --failed with an execution ID.');
      }

      if (executionId && options.success) {
         throw new Error('Cannot combine --success with an execution ID.');
      }

      const history = loadExecutionHistory();

      if (executionId) {
         const execution = history.find(item => item.id === executionId);

         if (!execution) {
            throw new Error(`Execution "${executionId}" not found.`);
         }

         displayExecutionDetails(execution);
         return;
      }

      const filteredHistory = options.failed
         ? history.filter(execution => execution.success === false)
         : options.success
            ? history.filter(execution => execution.success === true)
            : history;

      if (filteredHistory.length === 0) {
         if (options.failed) {
            console.log('No failed executions found.');
            return;
         }

         if (options.success) {
            console.log('No successful executions found.');
            return;
         }

         console.log('No execution history found.');
         return;
      }

      const limit = options.limit ?? 10;
      const executions = filteredHistory.slice(-limit).reverse();

      console.log(`Execution history (showing ${executions.length} of ${filteredHistory.length}):\n`);

      for (const execution of executions) {
         console.log(`Execution: ${execution.id}`);
         console.log(`  Date: ${formatDateTime(execution.startedAt)}`);
         console.log(`  Duration: ${formatDuration(execution.duration)}`);
         console.log(`  Status: ${execution.success ? 'Success' : 'Failed'}`);
         console.log(`  Tasks: ${formatTaskSummary(execution.tasks)}`);
         console.log();
      }
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
   }
}

module.exports = historyCommand;
