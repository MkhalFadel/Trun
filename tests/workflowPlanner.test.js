const test = require('node:test');
const assert = require('node:assert/strict');
const { createExecutionPlan } = require('../src/core/workflowPlanner');

test('creates an execution plan based on dependencies', () => {
   const tasks = {
      install: {
         dependsOn: []
      },
      build: {
         dependsOn: ['install']
      },
      lint: {
         dependsOn: ['install']
      },
      test: {
         dependsOn: ['build', 'lint']
      }
   };

   const plan = createExecutionPlan(tasks, 2);

   assert.deepEqual(plan, [
      ['install'],
      ['build', 'lint'],
      ['test']
   ]);
});

test('respects the maxParallel setting', () => {
   const tasks = {
      first: { dependsOn: [] },
      second: { dependsOn: [] },
      third: { dependsOn: [] },
      fourth: { dependsOn: [] },
      fifth: { dependsOn: [] }
   };

   const plan = createExecutionPlan(tasks, 2);

   assert.deepEqual(plan, [
      ['first', 'second'],
      ['third', 'fourth'],
      ['fifth']
   ]);
});

test('handles an empty workflow', () => {
   const plan = createExecutionPlan({}, 2);

   assert.deepEqual(plan, []);
});

test('rejects invalid dependencies', () => {
   const tasks = {
      build: {
         dependsOn: ['install']
      }
   };

   assert.throws(
      () => createExecutionPlan(tasks, 2),
      /Dependency validation failed/
   );
});