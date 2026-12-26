const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { shouldIgnoreWatchPath } = require('../src/commands/run');

const cliPath = path.resolve(__dirname, '../src/index.js');
const useIpcSignal = process.platform === 'win32';
const signalBootstrap = `
   process.once('message', signal => {
      process.disconnect();

      if (signal === 'SIGINT' || signal === 'SIGTERM') {
         process.emit(signal, signal);
      }
   });

   require(process.argv[1]);
`;

function createDirectory(t, name = 'trun-watch-') {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), name));

   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   return directory;
}

function writeConfig(directory, script) {
   fs.writeFileSync(path.join(directory, 'trun.yml'), `
version: 1

settings:
   maxParallel: 1

tasks:
   task:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(script)}]
`);
}

function startWatch(t, directory, args = []) {
   const childArgs = useIpcSignal
      ? ['-e', signalBootstrap, cliPath, 'run', '--watch', ...args]
      : ['--', cliPath, 'run', '--watch', ...args];
   const child = spawn(
      process.execPath,
      childArgs,
      {
         cwd: directory,
         stdio: ['ignore', 'pipe', 'pipe', ...(useIpcSignal ? ['ipc'] : [])]
      }
   );
   let stdout = '';
   let stderr = '';

   child.stdout.setEncoding('utf8');
   child.stderr.setEncoding('utf8');
   child.stdout.on('data', data => {
      stdout += data;
   });
   child.stderr.on('data', data => {
      stderr += data;
   });

   const closed = new Promise(resolve => {
      child.once('close', (code, signal) => resolve({ code, signal }));
   });

   async function waitForOutput(predicate, label = 'expected output') {
      if (predicate(stdout, stderr)) {
         return;
      }

      await new Promise((resolve, reject) => {
         const timeout = setTimeout(() => {
            cleanup();
            reject(new Error(
               `Timed out waiting for ${label}.\nstdout:\n${stdout}\nstderr:\n${stderr}`
            ));
         }, 10000);

         function check() {
            if (predicate(stdout, stderr)) {
               cleanup();
               resolve();
            }
         }

         function onClose() {
            cleanup();
            reject(new Error(
               `Watch process closed before ${label}.\nstdout:\n${stdout}\nstderr:\n${stderr}`
            ));
         }

         function cleanup() {
            clearTimeout(timeout);
            child.stdout.removeListener('data', check);
            child.stderr.removeListener('data', check);
            child.removeListener('close', onClose);
         }

         child.stdout.on('data', check);
         child.stderr.on('data', check);
         child.once('close', onClose);
         check();
      });
   }

   async function stop(signal = 'SIGINT') {
      function forceKill() {
         if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
         }
      }

      if (child.exitCode === null && child.signalCode === null) {
         if (useIpcSignal && child.connected) {
            child.send(signal, error => {
               if (error) {
                  forceKill();
               }
            });
         } else if (useIpcSignal) {
            forceKill();
         } else {
            child.kill(signal);
         }
      }

      let timeoutId;
      const timeout = new Promise((_, reject) => {
         timeoutId = setTimeout(() => {
            reject(new Error('Watch process did not shut down.'));
         }, 10000);
      });

      try {
         return await Promise.race([closed, timeout]);
      } catch (error) {
         forceKill();
         await closed;
         throw error;
      } finally {
         clearTimeout(timeoutId);
      }
   }

   t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
         await stop();
      }
   });

   return {
      child,
      get stdout() {
         return stdout;
      },
      get stderr() {
         return stderr;
      },
      waitForOutput,
      stop,
      closed
   };
}

function delay(milliseconds) {
   return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function countOutput(output, text) {
   return output.split(text).length - 1;
}

test('runs the workflow immediately and exits cleanly on SIGINT', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("TASK_INITIAL\\n");');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => output.includes('TASK_INITIAL'),
      'initial task execution'
   );

   const result = await watch.stop();

   assert.equal(result.code, 130);
   assert.match(watch.stdout, /Watching .* for changes/);
   assert.match(watch.stdout, /Received SIGINT; stopping watch mode/);
});

test('reruns after changes to nested files', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("TASK_NESTED\\n");');
   const nestedDirectory = path.join(directory, 'src', 'deep');
   fs.mkdirSync(nestedDirectory, { recursive: true });
   fs.writeFileSync(path.join(nestedDirectory, 'input.js'), 'initial');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => countOutput(output, 'TASK_NESTED') >= 1,
      'initial task execution'
   );

   fs.writeFileSync(path.join(nestedDirectory, 'input.js'), 'changed');
   await watch.waitForOutput(
      output => countOutput(output, 'TASK_NESTED') >= 2,
      'nested-file-triggered execution'
   );

   assert.match(watch.stdout, /Change detected:.*input\.js/);
   await watch.stop();
});

test('debounces a burst of file changes into one rerun', async t => {
   const directory = createDirectory(t);
   const watchedFile = path.join(directory, 'source.txt');
   fs.writeFileSync(watchedFile, 'initial');
   writeConfig(directory, 'process.stdout.write("TASK_DEBOUNCED\\n");');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => countOutput(output, 'TASK_DEBOUNCED') >= 1,
      'initial task execution'
   );

   for (const value of ['one', 'two', 'three']) {
      fs.writeFileSync(watchedFile, value);
      await delay(35);
   }

   await watch.waitForOutput(
      output => countOutput(output, 'TASK_DEBOUNCED') >= 2,
      'debounced rerun'
   );
   await delay(450);

   assert.equal(countOutput(watch.stdout, 'TASK_DEBOUNCED'), 2);
   await watch.stop();
});

test('queues changes during a workflow and never overlaps executions', async t => {
   const directory = createDirectory(t);
   const watchedFile = path.join(directory, 'source.txt');
   fs.writeFileSync(watchedFile, 'initial');
   writeConfig(directory, `
      process.stdout.write("TASK_START\\n");
      setTimeout(() => {
         process.stdout.write("TASK_END\\n");
      }, 800);
   `);
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => output.includes('TASK_START'),
      'first workflow start'
   );

   fs.writeFileSync(watchedFile, 'changed during execution');
   await watch.waitForOutput(
      output => output.includes('Change queued while workflow is running:'),
      'queued change notification'
   );
   await watch.waitForOutput(
      output => countOutput(output, 'TASK_START') >= 2 &&
         countOutput(output, 'TASK_END') >= 2,
      'queued workflow execution'
   );

   assert.ok(
      watch.stdout.indexOf('TASK_END') < watch.stdout.lastIndexOf('TASK_START'),
      'the first workflow must finish before the next starts'
   );
   await watch.stop();
});

test('reloads changed config and recovers after invalid configuration', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("CONFIG_FIRST\\n");');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => output.includes('CONFIG_FIRST'),
      'initial config execution'
   );

   fs.writeFileSync(path.join(directory, 'trun.yml'), 'version: [\n');
   await watch.waitForOutput(
      (output, errorOutput) =>
         output.includes('Change detected:') &&
         errorOutput.includes('Failed to parse configuration file'),
      'invalid config diagnostic'
   );

   writeConfig(directory, 'process.stdout.write("CONFIG_RECOVERED\\n");');
   await watch.waitForOutput(
      output => output.includes('CONFIG_RECOVERED'),
      'execution using reloaded valid config'
   );

   await watch.stop();
});

test('watches an env file outside the project directory', async t => {
   const parentDirectory = createDirectory(t, 'trun-watch-parent-');
   const projectDirectory = path.join(parentDirectory, 'project');
   const externalDirectory = path.join(parentDirectory, 'external');
   fs.mkdirSync(projectDirectory);
   fs.mkdirSync(externalDirectory);
   const envFile = path.join(externalDirectory, 'watch.env');
   fs.writeFileSync(envFile, 'WATCH_VALUE=before\n');
   writeConfig(projectDirectory, `
      process.stdout.write("ENV_VALUE:" + process.env.WATCH_VALUE + "\\n");
   `);
   const watch = startWatch(t, projectDirectory, ['--env-file', envFile]);

   await watch.waitForOutput(
      output => output.includes('ENV_VALUE:before'),
      'initial env-file value'
   );

   fs.writeFileSync(envFile, 'WATCH_VALUE=after\n');
   await watch.waitForOutput(
      output => output.includes('ENV_VALUE:after'),
      'env-file-triggered execution'
   );

   assert.match(watch.stdout, /Change detected:.*watch\.env/);
   await watch.stop();
});

test('does not rerun for changes in ignored directories', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("TASK_IGNORE_TEST\\n");');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => countOutput(output, 'TASK_IGNORE_TEST') >= 1,
      'initial task execution'
   );

   for (const ignoredDirectory of ['.git', 'node_modules', '.trun']) {
      const nested = path.join(directory, ignoredDirectory, 'nested');
      fs.mkdirSync(nested, { recursive: true });
      fs.writeFileSync(path.join(nested, 'ignored.txt'), 'ignored');
   }

   await delay(500);
   assert.equal(countOutput(watch.stdout, 'TASK_IGNORE_TEST'), 1);
   await watch.stop();
});

test('keeps watching after a workflow failure and recovers on a config change', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("TASK_FAILING\\n"); process.exit(1);');
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      (output, errorOutput) =>
         output.includes('TASK_FAILING') &&
         errorOutput.includes('Workflow failed.'),
      'failed workflow'
   );

   writeConfig(directory, 'process.stdout.write("TASK_RECOVERED\\n");');
   await watch.waitForOutput(
      output => output.includes('TASK_RECOVERED'),
      'successful workflow after failure'
   );

   await watch.stop();
});

test('finishes the running workflow and discards queued work on SIGTERM', async t => {
   const directory = createDirectory(t);
   const watchedFile = path.join(directory, 'source.txt');
   fs.writeFileSync(watchedFile, 'initial');
   writeConfig(directory, `
      process.stdout.write("SHUTDOWN_START\\n");
      setTimeout(() => {
         process.stdout.write("SHUTDOWN_END\\n");
      }, 800);
   `);
   const watch = startWatch(t, directory);

   await watch.waitForOutput(
      output => output.includes('SHUTDOWN_START'),
      'running workflow'
   );

   fs.writeFileSync(watchedFile, 'change to queue');
   await watch.waitForOutput(
      output => output.includes('Change queued while workflow is running:'),
      'queued change before shutdown'
   );

   const result = await watch.stop('SIGTERM');

   assert.equal(result.code, 143);
   assert.ok(watch.stdout.includes('SHUTDOWN_END'));
   assert.equal(countOutput(watch.stdout, 'SHUTDOWN_START'), 1);
});

test('rejects combining watch mode with dry-run', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("SHOULD_NOT_RUN\\n");');
   const result = await new Promise(resolve => {
      const child = spawn(
         process.execPath,
         ['--', cliPath, 'run', '--watch', '--dry-run'],
         { cwd: directory, encoding: 'utf8' }
      );
      let stderr = '';
      child.stderr.on('data', data => {
         stderr += data;
      });
      child.once('close', (code, signal) => resolve({ code, signal, stderr }));
   });

   assert.equal(result.code, 1);
   assert.match(result.stderr, /Cannot combine --watch with --dry-run/);
});

test('reports watcher setup errors and exits instead of hanging', async t => {
   const directory = createDirectory(t);
   writeConfig(directory, 'process.stdout.write("SHOULD_NOT_RUN\\n");');
   const missingEnvFile = path.join(directory, 'missing-parent', 'watch.env');
   const result = await new Promise(resolve => {
      const child = spawn(
         process.execPath,
         ['--', cliPath, 'run', '--watch', '--env-file', missingEnvFile],
         { cwd: directory, encoding: 'utf8' }
      );
      let stderr = '';
      child.stderr.on('data', data => {
         stderr += data;
      });
      child.once('close', (code, signal) => resolve({ code, signal, stderr }));
   });

   assert.equal(result.code, 1);
   assert.match(result.stderr, /Watch error:/);
});

test('identifies ignored watch paths', () => {
   for (const directory of ['.git', 'node_modules', '.trun']) {
      assert.equal(shouldIgnoreWatchPath(path.join('nested', directory, 'file')), true);
   }

   assert.equal(shouldIgnoreWatchPath(path.join('src', 'file.js')), false);
});
