const { loadExecutionHistory } = require('../storage/historyStore');
const { formatDateTime, formatDuration } = require('./historyFormatters');

function statusCommand() {
   try {
      const history = loadExecutionHistory();

      if (history.length === 0) {
         console.log('No execution history found.');
         return;
      }

      const execution = history.at(-1);

      console.log('Latest execution:\n');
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
         console.log(`    ${task.name}: ${task.status}`);
      }
   } catch (error) {
      console.error(`Error: ${error.message}`);
      process.exitCode = 1;
   }
}

module.exports = statusCommand;
