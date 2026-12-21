const { validateDependencies } = require('./dependencyValidator');
const { runTask } = require('./taskRunner');

async function runWorkflow(tasks, settings = {}, options = {}) {
   validateDependencies(tasks);

   const taskNames = Object.keys(tasks);
   const maxParallel = options.maxParallel ?? settings.maxParallel ?? 3;
   const defaultTimeout = options.timeout ?? settings.defaultTimeout;
   const defaultRetries = settings.retries ?? 0;
   const verbose = options.verbose ?? false;
   const continueOnError = options.continueOnError ?? false;

   const states = {};
   const results = [];
   const runningTasks = new Map();
   const completedStates = new Set(['success', 'failed', 'skipped']);

   for (const taskName of taskNames) {
      states[taskName] = 'pending';
   }

   let failed = false;

   async function executeTask(taskName) {
      const task = tasks[taskName];

      if (verbose) {
         console.log(`\n[${taskName}] Starting task.`);
      } else {
         console.log(`\nRunning task: ${taskName}`);
      }

      try {
         const result = await runTask(task, defaultTimeout, {
            verbose,
            taskName,
            configDirectory: options.configDirectory,
            workflowEnv: options.env,
            defaultRetries
         });

         results.push({
            taskName,
            ...result
         });

         states[taskName] = result.success ? 'success' : 'failed';

         if (!result.success) {
            if (!verbose) {
               console.error(`Task "${taskName}" failed.`);
            }

            failed = true;
         }
      } catch (error) {
         if (verbose) {
            console.error(`[${taskName}] Failed to start: ${error.message}`);
         } else {
            console.error(`Task "${taskName}" failed: ${error.message}`);
         }

         results.push({
            taskName,
            success: false,
            error: error.message
         });

         states[taskName] = 'failed';
         failed = true;
      }
   }

   while (true) {
      let stateChanged = false;
      const readyTasks = [];

      for (const taskName of taskNames) {
         if (states[taskName] !== 'pending') {
            continue;
         }

         const task = tasks[taskName];
         const dependencyStates = task.dependsOn.map(
            dependency => states[dependency]
         );

         if (!dependencyStates.every(state => completedStates.has(state))) {
            continue;
         }

         const condition = task.condition ?? 'success';
         const conditionMatches =
            condition === 'always' ||
            (
               condition === 'failure' &&
               dependencyStates.some(state => state !== 'success')
            ) ||
            (
               condition === 'success' &&
               dependencyStates.every(state => state === 'success')
            );
         const allowedAfterFailure =
            condition !== 'success' || !failed || continueOnError;

         if (conditionMatches && allowedAfterFailure) {
            readyTasks.push(taskName);
         } else {
            states[taskName] = 'skipped';
            stateChanged = true;
         }
      }

      for (const taskName of readyTasks) {
         if (runningTasks.size >= maxParallel) {
            break;
         }

         states[taskName] = 'running';
         stateChanged = true;

         const promise = executeTask(taskName).then(() => {
            runningTasks.delete(taskName);
         });

         runningTasks.set(taskName, promise);
      }

      if (runningTasks.size === 0) {
         if (!stateChanged) {
            break;
         }

         continue;
      }

      await Promise.race(runningTasks.values());
   }

   const skipped = taskNames.filter(
      taskName =>
         states[taskName] === 'pending' || states[taskName] === 'skipped'
   );

   for (const taskName of skipped) {
      states[taskName] = 'skipped';
   }

   return {
      success: !failed,
      results,
      skipped
   };
}

module.exports = {
   runWorkflow
};
