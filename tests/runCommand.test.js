const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadExecutionHistory } = require('../src/storage/historyStore');

const cliPath = path.resolve(__dirname, '../src/index.js');

function runCli(config, args = ['run'], keepDirectory = false, environment = process.env) {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));

   fs.writeFileSync(
      path.join(directory, 'trun.yml'),
      config
   );

   const result = runCliInDirectory(directory, args, environment);

   if (keepDirectory) {
      result.directory = directory;
   } else {
      fs.rmSync(directory, { recursive: true, force: true });
   }

   return result;
}

function runCliInDirectory(directory, args = ['run'], environment = process.env) {
   return spawnSync(process.execPath, ['--', cliPath, ...args], {
      cwd: directory,
      env: environment,
      encoding: 'utf8'
   });
}

function createParallelWorkflowConfig(maxParallel) {
   const tasks = ['first', 'second', 'third'].map(name => {
      const script = [
         "const fs = require('fs');",
         'const logPath = process.env.TRUN_MAX_PARALLEL_LOG;',
         `const name = ${JSON.stringify(name)};`,
         "fs.appendFileSync(logPath, JSON.stringify({ event: 'start', name }) + '\\n');",
         'setTimeout(() => {',
         "   fs.appendFileSync(logPath, JSON.stringify({ event: 'end', name }) + '\\n');",
         '}, 300);'
      ].join(' ');

      return `   ${name}:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(script)}]
      env:
         TRUN_MAX_PARALLEL_LOG: parallel.log`;
   }).join('\n\n');

   return `
version: 1

settings:
   maxParallel: ${maxParallel}

tasks:
${tasks}
`;
}

function getMaxConcurrentTasks(directory) {
   const events = fs.readFileSync(
      path.join(directory, 'parallel.log'),
      'utf8'
   ).trim().split('\n').map(line => JSON.parse(line));
   let running = 0;
   let maximum = 0;

   for (const event of events) {
      if (event.event === 'start') {
         running++;
         maximum = Math.max(maximum, running);
      } else {
         running--;
      }
   }

   return maximum;
}

test('runs the entire workflow when no task is specified', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   first:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "First task completed"]

   second:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Second task completed"]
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

test('passes workflow env to tasks with task and system env precedence', () => {
   const script = `
      process.stdout.write('ENV_RESULT=' + JSON.stringify({
         workflow: process.env.TRUN_WORKFLOW_VALUE,
         overridden: process.env.TRUN_OVERRIDE_VALUE,
         systemPath: process.env.PATH
      }) + '\\n');
   `;
   const config = `
version: 1

env:
   TRUN_WORKFLOW_VALUE: workflow-value
   TRUN_OVERRIDE_VALUE: workflow-value

tasks:
   inspect-env:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(script)}]
      env:
         TRUN_OVERRIDE_VALUE: task-value
`;

   const result = runCli(config);

   assert.equal(result.status, 0);
   const output = result.stdout.match(/ENV_RESULT=(\{[^\n]*\})/);

   assert.ok(output);
   assert.deepEqual(JSON.parse(output[1]), {
      workflow: 'workflow-value',
      overridden: 'task-value',
      systemPath: process.env.PATH
   });
});

test('applies env precedence from process through env file, workflow, and task', t => {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-env-file-'));
   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   const envFilePath = path.join(directory, 'settings.env');
   const resultPath = path.join(directory, 'observed-env.json');
   fs.writeFileSync(envFilePath, `
TRUN_FILE_WINS=file
TRUN_WORKFLOW_WINS=file
TRUN_TASK_WINS=file
TRUN_SECRET_VALUE=env-file-secret
`);

   const script = `
      const fs = require('fs');
      fs.writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({
         processOnly: process.env.TRUN_PROCESS_ONLY,
         fileWins: process.env.TRUN_FILE_WINS,
         workflowWins: process.env.TRUN_WORKFLOW_WINS,
         taskWins: process.env.TRUN_TASK_WINS
      }));
   `;
   const config = `
version: 1

env:
   TRUN_WORKFLOW_WINS: workflow
   TRUN_TASK_WINS: workflow

tasks:
   inspect:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(script)}]
      env:
         TRUN_TASK_WINS: task
`;
   fs.writeFileSync(path.join(directory, 'trun.yml'), config);

   const environment = {
      ...process.env,
      TRUN_PROCESS_ONLY: 'process',
      TRUN_FILE_WINS: 'process',
      TRUN_WORKFLOW_WINS: 'process',
      TRUN_TASK_WINS: 'process'
   };
   const result = runCliInDirectory(
      directory,
      ['run', '--env-file', 'settings.env'],
      environment
   );

   assert.equal(result.status, 0);
   assert.deepEqual(JSON.parse(fs.readFileSync(resultPath, 'utf8')), {
      processOnly: 'process',
      fileWins: 'file',
      workflowWins: 'workflow',
      taskWins: 'task'
   });
   assert.doesNotMatch(result.stdout, /env-file-secret/);
});

test('loads env files relative to the current directory and validates them during dry-run', t => {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-env-file-'));
   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   const markerPath = path.join(directory, 'task-ran');
   fs.writeFileSync(path.join(directory, 'settings.env'), 'SECRET=dry-run-secret\n');
   fs.writeFileSync(path.join(directory, 'trun.yml'), `
version: 1

tasks:
   task:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(
         `require('fs').writeFileSync(${JSON.stringify(markerPath)}, 'ran')`
      )}]
`);

   const result = runCliInDirectory(
      directory,
      ['run', '--env-file', 'settings.env', '--dry-run']
   );

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Dry run completed/);
   assert.doesNotMatch(result.stdout, /dry-run-secret/);
   assert.equal(fs.existsSync(markerPath), false);
   assert.equal(fs.existsSync(path.join(directory, '.trun', 'history.json')), false);

   fs.writeFileSync(path.join(directory, 'malformed.env'), 'MALFORMED\n');
   const invalidDryRun = runCliInDirectory(
      directory,
      ['run', '--env-file', 'malformed.env', '--dry-run']
   );

   assert.equal(invalidDryRun.status, 1);
   assert.match(invalidDryRun.stderr, /malformed\.env:1: Expected KEY=VALUE/);
   assert.equal(fs.existsSync(markerPath), false);
   assert.equal(fs.existsSync(path.join(directory, '.trun', 'history.json')), false);
});

test('overrides configured concurrency during normal execution', () => {
   const result = runCli(
      createParallelWorkflowConfig(1),
      ['run', '--max-parallel', '3'],
      true
   );

   try {
      assert.equal(result.status, 0);
      assert.equal(getMaxConcurrentTasks(result.directory), 3);
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('uses configured concurrency when --max-parallel is omitted', () => {
   const result = runCli(createParallelWorkflowConfig(2), ['run'], true);

   try {
      assert.equal(result.status, 0);
      assert.equal(getMaxConcurrentTasks(result.directory), 2);
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('uses --max-parallel when creating a dry-run plan', () => {
   const result = runCli(
      createParallelWorkflowConfig(1),
      ['run', '--dry-run', '--max-parallel', '3'],
      true
   );

   try {
      assert.equal(result.status, 0);
      assert.equal((result.stdout.match(/Group \d+:/g) || []).length, 1);
      assert.equal(
         fs.existsSync(path.join(result.directory, 'parallel.log')),
         false
      );
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('rejects invalid --max-parallel values', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
`;

   for (const maxParallel of ['0', '-1', '1.5', 'not-a-number']) {
      const result = runCli(config, ['run', '--max-parallel', maxParallel]);

      assert.equal(result.status, 1, `expected ${maxParallel} to be rejected`);
      assert.match(result.stderr, /max-parallel must be a positive integer/);
   }
});

test('keeps verbose task details disabled by default', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   build:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Build task completed"]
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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Build task completed"]
      cwd: .
`;

   const result = runCli(config, ['run', '--verbose']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /\[build\] Starting task/);
   assert.ok(result.stdout.includes(
      `[build] Command: ${process.execPath} -e console.log(process.argv[1] || '') Build task completed`
   ));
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

test('reruns failed tasks and their previously successful dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 60000

tasks:
   setup:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Setup task completed"]

   flaky:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(
         "const fs = require('fs'); if (fs.existsSync('.attempted')) process.exit(0); fs.writeFileSync('.attempted', 'yes'); process.exit(1);"
      )}]
      dependsOn: [setup]

   unrelated:
      command: echo
      args: ["Unrelated task completed"]
`;

   const firstRun = runCli(config, ['run'], true);

   try {
      assert.equal(firstRun.status, 1);
      assert.match(firstRun.stdout, /Successful: 1/);
      assert.match(firstRun.stdout, /Failed: 1/);

      const retryRun = runCliInDirectory(firstRun.directory, [
         'run',
         '--only-failed'
      ]);

      assert.equal(retryRun.status, 0);
      assert.match(retryRun.stdout, /Starting workflow \(2 tasks\)/);
      assert.match(retryRun.stdout, /Setup task completed/);
      assert.doesNotMatch(retryRun.stdout, /Unrelated task completed/);
      assert.match(retryRun.stdout, /Workflow completed successfully/);

      const history = loadExecutionHistory(firstRun.directory);
      assert.equal(history.length, 2);
      assert.deepEqual(
         history[1].tasks.map(task => [task.name, task.status]),
         [['setup', 'success'], ['flaky', 'success']]
      );
   } finally {
      fs.rmSync(firstRun.directory, { recursive: true, force: true });
   }
});

test('runs a shared dependency only once for multiple failed tasks', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 60000

tasks:
   shared:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Shared dependency completed"]

   first-failure:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "process.exit(1)"]
      dependsOn: [shared]

   second-failure:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "process.exit(1)"]
      dependsOn: [shared]
`;

   const firstRun = runCli(config, ['run', '--continue-on-error'], true);

   try {
      assert.equal(firstRun.status, 1);

      const retryRun = runCliInDirectory(firstRun.directory, [
         'run',
         '--only-failed',
         '--continue-on-error'
      ]);

      assert.equal(retryRun.status, 1);
      assert.match(retryRun.stdout, /Starting workflow \(3 tasks\)/);
      assert.equal(
         (retryRun.stdout.match(/Shared dependency completed/g) || []).length,
         1
      );
   } finally {
      fs.rmSync(firstRun.directory, { recursive: true, force: true });
   }
});

test('reports removed failed tasks without modifying history', () => {
   const originalConfig = `
version: 1

tasks:
   removed-task:
      command: trun-nonexistent-command
`;
   const firstRun = runCli(originalConfig, ['run'], true);

   try {
      assert.equal(firstRun.status, 1);

      const historyPath = path.join(
         firstRun.directory,
         '.trun',
         'history.json'
      );
      const historyBefore = fs.readFileSync(historyPath, 'utf8');

      fs.writeFileSync(
         path.join(firstRun.directory, 'trun.yml'),
         `
version: 1

tasks:
   current-task:
      command: echo
`
      );

      const onlyFailedRun = runCliInDirectory(firstRun.directory, [
         'run',
         '--only-failed'
      ]);

      assert.equal(onlyFailedRun.status, 1);
      assert.match(
         onlyFailedRun.stderr,
         /Error: Task "removed-task" not found/
      );
      assert.equal(fs.readFileSync(historyPath, 'utf8'), historyBefore);
   } finally {
      fs.rmSync(firstRun.directory, { recursive: true, force: true });
   }
});

test('reports when there is no previous execution history', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
`;

   const missingHistory = runCli(config, ['run', '--only-failed']);

   assert.equal(missingHistory.status, 1);
   assert.match(missingHistory.stderr, /No previous execution found in history/);

   const emptyHistory = runCli(config, ['run', '--dry-run'], true);

   try {
      assert.equal(emptyHistory.status, 0);

      const historyDirectory = path.join(emptyHistory.directory, '.trun');
      fs.mkdirSync(historyDirectory);
      fs.writeFileSync(path.join(historyDirectory, 'history.json'), '[]');

      const result = runCliInDirectory(emptyHistory.directory, [
         'run',
         '--only-failed'
      ]);

      assert.equal(result.status, 1);
      assert.match(result.stderr, /No previous execution found in history/);
   } finally {
      fs.rmSync(emptyHistory.directory, { recursive: true, force: true });
   }
});

test('reports when the latest execution has no failed tasks', () => {
   const config = `
version: 1

tasks:
   task:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Task completed"]
`;

   const firstRun = runCli(config, ['run'], true);

   try {
      assert.equal(firstRun.status, 0);

      const onlyFailedRun = runCliInDirectory(firstRun.directory, [
         'run',
         '--only-failed'
      ]);

      assert.equal(onlyFailedRun.status, 1);
      assert.match(
         onlyFailedRun.stderr,
         /The latest execution has no failed tasks to rerun/
      );
      assert.equal(loadExecutionHistory(firstRun.directory).length, 1);
   } finally {
      fs.rmSync(firstRun.directory, { recursive: true, force: true });
   }
});

test('supports dry runs of failed tasks and dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 1
   defaultTimeout: 60000

tasks:
   setup:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Setup task completed"]

   broken:
      command: trun-nonexistent-command
      dependsOn: [setup]
`;

   const firstRun = runCli(config, ['run'], true);

   try {
      assert.equal(firstRun.status, 1);

      const dryRun = runCliInDirectory(firstRun.directory, [
         'run',
         '--only-failed',
         '--dry-run'
      ]);

      assert.equal(dryRun.status, 0);
      assert.match(dryRun.stdout, /Execution plan \(2 tasks\)/);
      assert.ok(dryRun.stdout.includes(
         `setup: ${process.execPath} -e console.log(process.argv[1] || '') Setup task completed`
      ));
      assert.match(dryRun.stdout, /broken: trun-nonexistent-command/);
      assert.match(dryRun.stdout, /No commands were executed/);
      assert.equal(loadExecutionHistory(firstRun.directory).length, 1);
   } finally {
      fs.rmSync(firstRun.directory, { recursive: true, force: true });
   }
});

test('rejects combining --only-failed with a targeted task', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
`;

   const result = runCli(config, ['run', 'task', '--only-failed']);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /Cannot combine --only-failed with a task name/);
});

test('runs a task with its dependency and excludes unrelated tasks', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   setup:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Setup task completed"]

   build:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Build task completed"]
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

test('runs all tasks with an exact tag and deduplicates recursive dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 1

tasks:
   base:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Base task completed"]

   shared:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Shared task completed"]
      dependsOn: [base]

   web:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Web task completed"]
      dependsOn: [shared]
      tags: [release]

   api:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "API task completed"]
      dependsOn: [shared]
      tags: [release]

   other:
      command: echo
      args: ["Other task completed"]
      tags: [Release]
`;

   const result = runCli(config, ['run', '--tag', 'release']);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /Starting workflow \(4 tasks\)/);
   assert.match(result.stdout, /Base task completed/);
   assert.equal(
      (result.stdout.match(/Shared task completed/g) || []).length,
      1
   );
   assert.match(result.stdout, /Web task completed/);
   assert.match(result.stdout, /API task completed/);
   assert.doesNotMatch(result.stdout, /Other task completed/);
});

test('reports when no tasks match a tag', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
      tags: [release]
`;

   const result = runCli(config, ['run', '--tag', 'missing']);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /No tasks found with tag "missing"/);
});

test('rejects combining --tag with a task name or --only-failed', () => {
   const config = `
version: 1

tasks:
   task:
      command: echo
      tags: [release]
`;

   const withTaskName = runCli(config, ['run', 'task', '--tag', 'release']);
   assert.equal(withTaskName.status, 1);
   assert.match(withTaskName.stderr, /Cannot combine --tag with a task name/);

   const withOnlyFailed = runCli(config, ['run', '--tag', 'release', '--only-failed']);
   assert.equal(withOnlyFailed.status, 1);
   assert.match(withOnlyFailed.stderr, /Cannot combine --tag with --only-failed/);
});

test('uses tag-selected tasks and max-parallel override in a dry run', () => {
   const config = `
version: 1

settings:
   maxParallel: 1

tasks:
   first:
      command: echo
      args: ["First tagged task"]
      tags: [release]

   second:
      command: echo
      args: ["Second tagged task"]
      tags: [release]

   third:
      command: echo
      args: ["Third tagged task"]
      tags: [release]

   unrelated:
      command: echo
      args: ["Unrelated task"]
`;

   const result = runCli(
      config,
      ['run', '--tag', 'release', '--dry-run', '--max-parallel', '3'],
      true
   );

   try {
      assert.equal(result.status, 0);
      assert.match(result.stdout, /Execution plan \(3 tasks\)/);
      assert.equal((result.stdout.match(/Group \d+:/g) || []).length, 1);
      assert.match(result.stdout, /first: echo First tagged task/);
      assert.match(result.stdout, /second: echo Second tagged task/);
      assert.match(result.stdout, /third: echo Third tagged task/);
      assert.doesNotMatch(result.stdout, /Unrelated task/);
      assert.equal(
         fs.existsSync(path.join(result.directory, '.trun', 'history.json')),
         false
      );
   } finally {
      fs.rmSync(result.directory, { recursive: true, force: true });
   }
});

test('preserves verbose and continue-on-error behavior for tagged tasks', () => {
   const config = `
version: 1

settings:
   maxParallel: 1

tasks:
   failing:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "process.exit(1)"]
      tags: [release]

   succeeding:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Tagged task completed"]
      tags: [release]

   unrelated:
      command: echo
      args: ["Unrelated task completed"]
`;

   const result = runCli(config, [
      'run',
      '--tag',
      'release',
      '--continue-on-error',
      '--verbose',
      '--timeout',
      '10000'
   ]);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /\[failing\] Starting task/);
   assert.match(result.stdout, /Tagged task completed/);
   assert.doesNotMatch(result.stdout, /Unrelated task completed/);
});

test('runs an always-conditioned task in a targeted workflow after dependency failure', () => {
   const config = `
version: 1

settings:
   maxParallel: 1

tasks:
   setup:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "process.exit(1)"]

   cleanup:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Cleanup task completed"]
      dependsOn: [setup]
      condition: always

   unrelated:
      command: echo
      args: ["Unrelated task completed"]
`;

   const result = runCli(config, ['run', 'cleanup']);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /Starting workflow \(2 tasks\)/);
   assert.match(result.stdout, /Cleanup task completed/);
   assert.doesNotMatch(result.stdout, /Unrelated task completed/);
   assert.match(result.stdout, /Failed: 1/);
   assert.match(result.stdout, /Successful: 1/);
});

test('runs a task with multiple levels of dependencies', () => {
   const config = `
version: 1

settings:
   maxParallel: 3
   defaultTimeout: 60000

tasks:
   install:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Install task completed"]

   build:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Build task completed"]
      dependsOn: [install]

   test:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Test task completed"]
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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "First task completed"]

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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Independent task completed"]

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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "First task completed"]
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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "First task completed"]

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
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Setup task completed"]

   build:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", "console.log(process.argv[1] || '')", "Build task completed"]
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
