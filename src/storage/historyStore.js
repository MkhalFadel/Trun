const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const taskStatuses = ['success', 'failed', 'skipped'];

function getHistoryPath(directory) {
   return path.join(directory, '.trun', 'history.json');
}

function invalidHistory(message) {
   return new Error(`Invalid execution history: ${message}`);
}

function validateExecution(execution, index) {
   const prefix = `execution at index ${index}`;

   if (!execution || typeof execution !== 'object' || Array.isArray(execution)) {
      throw invalidHistory(`${prefix} must be an object.`);
   }

   if (typeof execution.id !== 'string' || execution.id.trim() === '') {
      throw invalidHistory(`${prefix} must have an ID.`);
   }

   if (
      typeof execution.startedAt !== 'string' ||
      Number.isNaN(Date.parse(execution.startedAt))
   ) {
      throw invalidHistory(`${prefix} must have a valid start date.`);
   }

   if (
      typeof execution.duration !== 'number' ||
      !Number.isFinite(execution.duration) ||
      execution.duration < 0
   ) {
      throw invalidHistory(`${prefix} must have a non-negative duration.`);
   }

   if (typeof execution.success !== 'boolean') {
      throw invalidHistory(`${prefix} must have a success status.`);
   }

   if (!Array.isArray(execution.tasks)) {
      throw invalidHistory(`${prefix} must have a tasks array.`);
   }

   for (const [taskIndex, task] of execution.tasks.entries()) {
      if (!task || typeof task !== 'object' || Array.isArray(task)) {
         throw invalidHistory(`${prefix} has an invalid task at index ${taskIndex}.`);
      }

      if (typeof task.name !== 'string' || task.name.trim() === '') {
         throw invalidHistory(`${prefix} has a task without a name.`);
      }

      if (typeof task.status !== 'string' || task.status.trim() === '') {
         throw invalidHistory(`${prefix} has a task without a status.`);
      }

      if (!taskStatuses.includes(task.status)) {
         throw invalidHistory(`${prefix} has a task with an invalid status.`);
      }

      if (
         task.duration !== undefined &&
         (
            typeof task.duration !== 'number' ||
            !Number.isFinite(task.duration) ||
            task.duration < 0
         )
      ) {
         throw invalidHistory(`${prefix} has a task with an invalid duration.`);
      }

      if (
         task.attempts !== undefined &&
         (!Number.isInteger(task.attempts) || task.attempts < 0)
      ) {
         throw invalidHistory(`${prefix} has a task with invalid attempts.`);
      }
   }
}

function loadExecutionHistory(directory = process.cwd()) {
   const historyPath = getHistoryPath(directory);

   if (!fs.existsSync(historyPath)) {
      return [];
   }

   const content = fs.readFileSync(historyPath, 'utf8');

   if (content.trim() === '') {
      return [];
   }

   let history;

   try {
      history = JSON.parse(content);
   } catch (error) {
      throw invalidHistory('expected valid JSON data.');
   }

   if (!Array.isArray(history)) {
      throw invalidHistory('expected an array of executions.');
   }

   history.forEach(validateExecution);

   return history;
}

function saveExecution(execution, directory = process.cwd()) {
   const historyDirectory = path.join(directory, '.trun');
   const historyPath = getHistoryPath(directory);
   const history = loadExecutionHistory(directory);

   const savedExecution = {
      id: randomUUID(),
      ...execution
   };

   history.push(savedExecution);

   fs.mkdirSync(historyDirectory, { recursive: true });

   fs.writeFileSync(
      historyPath,
      `${JSON.stringify(history, null, 3)}\n`
   );

   return savedExecution;
}

module.exports = {
   loadExecutionHistory,
   saveExecution
};
