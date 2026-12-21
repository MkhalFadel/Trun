const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadExecutionHistory } = require('../src/storage/historyStore');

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

test('runs the entire workflow when no task is specified', () => {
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

test('keeps verbose task details disabled by default', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   build:
      command: echo
      args: ["Build task completed"]
`;

   const result = runCli(config);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Running task: build/);
   assert.doesNotMatch(result.stdout, /\[build\] Command:/);
   assert.doesNotMatch(result.stdout, /\[build\] Attempt/);
});

test('displays detailed task information with --verbose', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   build:
      command: echo
      args: ["Build task completed"]
      cwd: .
`;

   const result = runCli(config, ['run', '--verbose']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /\[build\] Starting task/);
   assert.match(result.stdout, /\[build\] Command: echo Build task completed/);
   assert.match(result.stdout, /\[build\] Working directory:/);
   assert.match(result.stdout, /\[build\] Attempt 1 of 1/);
   assert.match(result.stdout, /\[build\] Result: succeeded\. Exit code: 0\. Duration:/);
   assert.match(result.stdout, /Build task completed/);
});

test('uses --timeout as the default while preserving task timeout precedence', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 100

tasks:
   cli-timeout:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "setTimeout(() => {}, 300)"]

   task-timeout:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "setTimeout(() => {}, 300)"]
      timeout: 100
`;

   const result = runCli(config, ['run', '--timeout', '1000', '--verbose']);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /\[cli-timeout\] Result: succeeded/);
   assert.match(result.stdout, /\[task-timeout\] Result: timed out/);
});

test('uses the configured default timeout when --timeout is omitted', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 100

tasks:
   slow:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "setTimeout(() => {}, 300)"]
`;

   const result = runCli(config, ['run', '--verbose']);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /\[slow\] Result: timed out/);
});

test('rejects invalid --timeout values', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
`;

   for (const timeout of ['0', '-1', '1.5', 'not-a-number']) {
      const result = runCli(config, ['run', '--timeout', timeout]);

      assert.equal(result.status, 1, `expected ${timeout} to be rejected`);
      assert.match(result.stderr, /Timeout must be a positive integer/);
   }
});

test('runs a task with its dependency and excludes unrelated tasks', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   setup:
      command: echo
      args: ["Setup task completed"]

   build:
      command: echo
      args: ["Build task completed"]
      dependsOn: [setup]

   lint:
      command: echo
      args: ["Lint task completed"]
`;

   const result = runCli(config, ['run', 'build']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Starting workflow \(2 tasks\)/);
   assert.match(result.stdout, /Setup task completed/);
   assert.match(result.stdout, /Build task completed/);
   assert.doesNotMatch(result.stdout, /Lint task completed/);
   assert.match(result.stdout, /Successful: 2/);
});

test('runs a task with multiple levels of dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   install:
      command: echo
      args: ["Install task completed"]

   build:
      command: echo
      args: ["Build task completed"]
      dependsOn: [install]

   test:
      command: echo
      args: ["Test task completed"]
      dependsOn: [build]
`;

   const result = runCli(config, ['run', 'test']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Starting workflow \(3 tasks\)/);
   assert.ok(
      result.stdout.indexOf('Install task completed') <
      result.stdout.indexOf('Build task completed')
   );
   assert.ok(
      result.stdout.indexOf('Build task completed') <
      result.stdout.indexOf('Test task completed')
   );
   assert.match(result.stdout, /Successful: 3/);
});

test('reports an error for an unknown task', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   build:
      command: echo
      args: ["Build task completed"]
`;

   const result = runCli(config, ['run', 'missing-task']);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /Error: Task "missing-task" not found/);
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

test('forwards --continue-on-error to the workflow runner', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 60000

tasks:
   broken:
      command: trun-nonexistent-command

   independent:
      command: echo
      args: ["Independent task completed"]

   dependent:
      command: echo
      args: ["Dependent task completed"]
      dependsOn: [broken]
`;

   const result = runCli(config, ['run', '--continue-on-error']);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /Independent task completed/);
   assert.doesNotMatch(result.stdout, /Dependent task completed/);
   assert.match(result.stdout, /Successful: 1/);
   assert.match(result.stdout, /Failed: 1/);
   assert.match(result.stdout, /Skipped: 1/);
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

   const result = runCli(config, ['run', '--dry-run', '--continue-on-error']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Execution plan \(3 tasks\)/);
   assert.match(result.stdout, /Group 1:/);
   assert.match(result.stdout, /Group 2:/);
   assert.match(result.stdout, /Dry run completed/);
   assert.doesNotMatch(result.stdout, /Running task:/);
   assert.doesNotMatch(result.stdout, /Workflow summary:/);
});

test('displays a dry-run plan for a task and its dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 2
   defaultTimeout: 60000

tasks:
   install:
      command: echo
      args: ["Install task completed"]

   build:
      command: echo
      args: ["Build task completed"]
      dependsOn: [install]

   lint:
      command: echo
      args: ["Lint task completed"]
`;

   const result = runCli(config, ['run', 'build', '--dry-run']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Execution plan \(2 tasks\)/);
   assert.match(result.stdout, /install: echo Install task completed/);
   assert.match(result.stdout, /build: echo Build task completed/);
   assert.doesNotMatch(result.stdout, /lint: echo Lint task completed/);
   assert.match(result.stdout, /Dry run completed/);
   assert.doesNotMatch(result.stdout, /Running task:/);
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

test('saves a valid failed history entry when a command cannot start', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   broken:
      command: trun-nonexistent-command
`;

   const result = runCli(config, ['run'], true);

   try {
      assert.equal(result.status, 1);

      const history = loadExecutionHistory(result.directory);

      assert.equal(history.length, 1);
      assert.equal(history[0].tasks[0].name, 'broken');
      assert.equal(history[0].tasks[0].status, 'failed');
      assert.equal(history[0].tasks[0].duration, undefined);
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('saves only the selected task and its dependencies to history', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   setup:
      command: echo
      args: ["Setup task completed"]

   build:
      command: echo
      args: ["Build task completed"]
      dependsOn: [setup]

   lint:
      command: echo
      args: ["Lint task completed"]
`;

   const result = runCli(config, ['run', 'build'], true);

   try {
      assert.equal(result.status, 0);

      const history = loadExecutionHistory(result.directory);
      const savedTaskNames = history[0].tasks.map(task => task.name).sort();

      assert.equal(history.length, 1);
      assert.deepEqual(savedTaskNames, ['build', 'setup']);
      assert.ok(!savedTaskNames.includes('lint'));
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
