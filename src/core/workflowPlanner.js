const { validateDependencies } = require('./dependencyValidator');

function createExecutionPlan(tasks, maxParallel = 3) {
   validateDependencies(tasks);

   if (!Number.isInteger(maxParallel) || maxParallel < 1) {
      throw new Error('maxParallel must be a positive integer.');
   }

   const pending = new Set(Object.keys(tasks));
   const plannedTasks = new Set();
   const plan = [];

   while (pending.size > 0) {
      const readyTasks = [...pending].filter(taskName => {
         return tasks[taskName].dependsOn.every(
            dependency => plannedTasks.has(dependency)
         );
      });

      if (readyTasks.length === 0) {
         break;
      }

      const batch = readyTasks.slice(0, maxParallel);

      plan.push(batch);

      for (const taskName of batch) {
         pending.delete(taskName);
         plannedTasks.add(taskName);
      }
   }

   return plan;
}

module.exports = {
   createExecutionPlan
};