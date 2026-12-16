const { loadExecutionHistory } = require('../storage/historyStore');

function formatDateTime(startedAt) {
   return new Date(startedAt)
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, ' UTC');
}

function formatDuration(duration) {
   if (duration < 1000) {
      return `${duration}ms`;
   }

   const totalSeconds = duration / 1000;

   if (totalSeconds < 60) {
      return `${Number(totalSeconds.toFixed(3))}s`;
   }

   const hours = Math.floor(totalSeconds / 3600);
   const minutes = Math.floor((totalSeconds % 3600) / 60);
   const seconds = Number((totalSeconds % 60).toFixed(3));
   const parts = [];

   if (hours > 0) {
      parts.push(`${hours}h`);
   }

   if (minutes > 0 || hours > 0) {
      parts.push(`${minutes}m`);
   }

   if (seconds > 0 || parts.length === 0) {
      parts.push(`${seconds}s`);
   }

   return parts.join(' ');
}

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

      if (task.error != undefined) {
         console.log(`      Error: ${task.error}`);
      }
   }
}

function historyCommand(executionId, options = {}) {
   try {
      const history = loadExecutionHistory();

      if (executionId) {
         const execution = history.find(item => item.id === executionId);

         if (!execution) {
            throw new Error(`Execution "${executionId}" not found.`);
         }

         displayExecutionDetails(execution);
         return;
      }

      if (history.length === 0) {
         console.log('No execution history found.');
         return;
      }

      const limit = options.limit ?? 10;
      const executions = history.slice(-limit).reverse();

      console.log(`Execution history (showing ${executions.length} of ${history.length}):\n`);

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
