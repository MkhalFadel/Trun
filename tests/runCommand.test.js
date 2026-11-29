const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const cliPath = path.resolve(__dirname, '../src/index.js');

function runCli(config, args = ['run'], keepDirectory = false) {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));

   fs.writeFileSync(
      path.join(directory, 'trun.yml'),
      config
   );

   const result = spawnSync(process.execPath, [cliPath, ...args], {
      cwd: directory,
      encoding: 'utf8'
   });

   if (keepDirectory) {
      result.directory = directory;
   } else {
      fs.rmSync(directory, { recursive: true, force: true });
   }

   return result;
}

test('runs all configured tasks successfully', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]

   second:
      command: echo
      args: ["Second task completed"]
      dependsOn: [first]
`;

   const result = runCli(config);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Successful: 2/);
   assert.match(result.stdout, /Failed: 0/);
   assert.match(result.stdout, /Skipped: 0/);
   assert.ok(
      result.stdout.indexOf('First task completed') <
      result.stdout.indexOf('Second task completed')
   );
});

test('handles an empty workflow', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks: {}
`;

   const result = runCli(config);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /No tasks configured/);
});

test('stops execution when a task fails', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]

   second:
      command: trun-nonexistent-command
      dependsOn: [first]

   third:
      command: echo
      args: ["Third task completed"]
      dependsOn: [second]
`;

   const result = runCli(config);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /Successful: 1/);
   assert.match(result.stdout, /Failed: 1/);
   assert.match(result.stdout, /Skipped: 1/);
   assert.match(result.stderr, /Workflow failed/);
   assert.doesNotMatch(result.stdout, /Third task completed/);
});

test('displays the execution plan without running commands', () => {
   const config = `
version: 1

settings:
   maxParallel: 2
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]

   second:
      command: echo
      args: ["Second task completed"]

   third:
      command: echo
      args: ["Third task completed"]
      dependsOn: [first, second]
`;

   const result = runCli(config, ['run', '--dry-run']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Execution plan \(3 tasks\)/);
   assert.match(result.stdout, /Group 1:/);
   assert.match(result.stdout, /Group 2:/);
   assert.match(result.stdout, /Dry run completed/);
   assert.doesNotMatch(result.stdout, /Running task:/);
   assert.doesNotMatch(result.stdout, /Running task:/);
   assert.doesNotMatch(result.stdout, /Workflow summary:/);
});

test('does not execute commands during a dry run', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: trun-nonexistent-command
`;

   const result = runCli(config, ['run', '--dry-run']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /trun-nonexistent-command/);
   assert.match(result.stdout, /No commands were executed/);
   assert.doesNotMatch(result.stderr, /Failed to start/);
});

test('saves successful workflow executions to history', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]
`;

   const result = runCli(config, ['run'], true);

   try {
      assert.equal(result.status, 0);

      const historyPath = path.join(
         result.directory,
         '.trun',
         'history.json'
      );

      const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));

      assert.equal(history.length, 1);
      assert.equal(history[0].success, true);
      assert.equal(history[0].tasks[0].name, 'first');
      assert.equal(history[0].tasks[0].status, 'success');
      assert.equal(history[0].tasks[0].attempts, 1);
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('saves failed and skipped tasks to history', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]

   second:
      command: trun-nonexistent-command
      dependsOn: [first]

   third:
      command: echo
      args: ["Third task completed"]
      dependsOn: [second]
`;

   const result = runCli(config, ['run'], true);

   try {
      assert.equal(result.status, 1);

      const historyPath = path.join(
         result.directory,
         '.trun',
         'history.json'
      );

      const history = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
      const tasks = history[0].tasks;

      assert.equal(history.length, 1);
      assert.equal(history[0].success, false);
      assert.equal(tasks[0].status, 'success');
      assert.equal(tasks[1].status, 'failed');
      assert.equal(tasks[2].status, 'skipped');
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('does not save history during a dry run', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: echo
      args: ["First task completed"]
`;

   const result = runCli(config, ['run', '--dry-run'], true);

   try {
      assert.equal(result.status, 0);

      const historyPath = path.join(
         result.directory,
         '.trun',
         'history.json'
      );

      assert.equal(fs.existsSync(historyPath), false);
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});