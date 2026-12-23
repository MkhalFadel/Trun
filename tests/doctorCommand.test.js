const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { saveExecution } = require('../src/storage/historyStore');
const {
   findExecutable,
   checkTaskExecutable
} = require('../src/commands/doctor');

const cliPath = path.resolve(__dirname, '../src/index.js');

function createDirectory(t) {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-doctor-'));

   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   return directory;
}

function writeConfig(directory, contents) {
   const configPath = path.join(directory, 'trun.yml');
   fs.writeFileSync(configPath, contents);
   return configPath;
}

function runDoctor(directory) {
   return spawnSync(process.execPath, [cliPath, 'doctor'], {
      cwd: directory,
      encoding: 'utf8'
   });
}

test('reports successful checks and leaves project files and history unchanged', t => {
   const directory = createDirectory(t);
   const taskDirectory = path.join(directory, 'task-directory');
   const configPath = writeConfig(directory, `
version: 1

tasks:
   prepare:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(
         `require('fs').writeFileSync(${JSON.stringify(path.join(directory, 'task-ran'))}, 'ran')`
      )}]
      cwd: ./task-directory

   build:
      command: ${JSON.stringify(process.execPath)}
      dependsOn: [prepare]
`);

   fs.mkdirSync(taskDirectory);
   saveExecution({
      startedAt: new Date().toISOString(),
      duration: 1,
      success: true,
      tasks: []
   }, directory);

   const configBefore = fs.readFileSync(configPath, 'utf8');
   const historyPath = path.join(directory, '.trun', 'history.json');
   const historyBefore = fs.readFileSync(historyPath, 'utf8');
   const result = runDoctor(directory);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /PASS Configuration discovery/);
   assert.match(result.stdout, /PASS Configuration schema/);
   assert.match(result.stdout, /PASS Task working directories/);
   assert.match(result.stdout, /PASS Dependencies/);
   assert.match(result.stdout, /PASS Task "prepare" executable/);
   assert.match(result.stdout, /PASS Execution history/);
   assert.match(result.stdout, /Summary: \d+ PASS, 0 WARN, 0 FAIL/);
   assert.equal(fs.readFileSync(configPath, 'utf8'), configBefore);
   assert.equal(fs.readFileSync(historyPath, 'utf8'), historyBefore);
   assert.equal(fs.existsSync(path.join(directory, 'task-ran')), false);
});

test('reports missing configuration and warns about missing history', t => {
   const directory = createDirectory(t);
   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Configuration discovery/);
   assert.match(result.stdout, /WARN Execution history: No execution history exists yet/);
   assert.match(result.stdout, /Summary: \d+ PASS, \d+ WARN, \d+ FAIL/);
});

test('continues the history check when configuration loading fails', t => {
   const directory = createDirectory(t);
   const configPath = writeConfig(directory, 'version: [');
   saveExecution({
      startedAt: new Date().toISOString(),
      duration: 1,
      success: true,
      tasks: []
   }, directory);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /PASS Configuration discovery/);
   assert.match(result.stdout, /FAIL Configuration loading/);
   assert.match(result.stdout, /WARN Dependencies: Skipped/);
   assert.match(result.stdout, /PASS Execution history/);
   assert.equal(fs.readFileSync(configPath, 'utf8'), 'version: [');
});

test('reports schema and working-directory failures while continuing other checks', t => {
   const directory = createDirectory(t);
   writeConfig(directory, `
version: 1

tasks:
   build:
      command: ${JSON.stringify(process.execPath)}
      cwd: ./missing-directory
      condition: invalid
`);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Configuration schema/);
   assert.match(result.stdout, /WARN Dependencies: Skipped/);
   assert.match(result.stdout, /WARN Task executables: Skipped/);
   assert.match(result.stdout, /WARN Execution history/);
});

test('reports invalid working directories and continues dependency and executable checks', t => {
   const directory = createDirectory(t);
   writeConfig(directory, `
version: 1

tasks:
   build:
      command: ${JSON.stringify(process.execPath)}
      cwd: ./missing-directory
`);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /PASS Configuration schema/);
   assert.match(result.stdout, /FAIL Task working directories/);
   assert.match(result.stdout, /PASS Dependencies/);
   assert.match(result.stdout, /PASS Task "build" executable/);
});

test('reports missing and circular dependencies and still checks executables', t => {
   const directory = createDirectory(t);
   writeConfig(directory, `
version: 1

tasks:
   first:
      command: ${JSON.stringify(process.execPath)}
      dependsOn: [missing, second]

   second:
      command: ${JSON.stringify(process.execPath)}
      dependsOn: [first]
`);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Dependencies/);
   assert.match(result.stdout, /depends on "missing"/);
   assert.match(result.stdout, /Circular dependency detected/);
   assert.match(result.stdout, /PASS Task "first" executable/);
});

test('reports unavailable task executables without executing commands', t => {
   const directory = createDirectory(t);
   writeConfig(directory, `
version: 1

tasks:
   missing:
      command: trun-doctor-command-that-does-not-exist
`);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Task "missing" executable/);
   assert.match(result.stdout, /was not found on PATH/);
});

test('checks PATH from task env and resolves relative commands from task cwd', t => {
   const directory = createDirectory(t);
   const workingDirectory = path.join(directory, 'working');
   const executableDirectory = path.join(workingDirectory, 'bin');
   const executableName = process.platform === 'win32' ? 'doctor-probe.EXE' : 'doctor-probe';
   const executablePath = path.join(executableDirectory, executableName);

   fs.mkdirSync(executableDirectory, { recursive: true });
   fs.writeFileSync(executablePath, 'not executed');
   if (process.platform !== 'win32') {
      fs.chmodSync(executablePath, 0o755);
   }

   const task = {
      command: 'doctor-probe',
      cwd: './working',
      env: {
         PATH: executableDirectory
      }
   };
   const result = checkTaskExecutable(
      task,
      { PATH: directory },
      directory
   );

   assert.equal(result.status, 'pass');
   assert.equal(result.path, executablePath);
});

test('uses Windows PATHEXT candidates and warns for batch files', t => {
   const directory = createDirectory(t);
   const binDirectory = path.join(directory, 'bin');
   fs.mkdirSync(binDirectory);
   fs.writeFileSync(path.join(binDirectory, 'doctor-probe.EXE'), '');
   fs.writeFileSync(path.join(binDirectory, 'batch-probe.CMD'), '');
   const environment = {
      PATH: binDirectory,
      PATHEXT: '.EXE;.CMD'
   };

   const executable = findExecutable(
      'doctor-probe',
      directory,
      environment,
      'win32'
   );
   const batchFile = findExecutable(
      'batch-probe',
      directory,
      environment,
      'win32'
   );

   assert.equal(executable.status, 'pass');
   assert.match(executable.path, /doctor-probe\.EXE$/i);
   assert.equal(batchFile.status, 'warn');
   assert.match(batchFile.message, /without one/);
});

test('uses POSIX executable permissions when searching PATH', {
   skip: process.platform === 'win32'
}, t => {
   const directory = createDirectory(t);
   const executablePath = path.join(directory, 'doctor-probe');
   fs.writeFileSync(executablePath, 'not executed');
   fs.chmodSync(executablePath, 0o755);

   const result = findExecutable(
      'doctor-probe',
      directory,
      { PATH: directory },
      'linux'
   );

   assert.equal(result.status, 'pass');
   assert.equal(result.path, executablePath);
});

test('reports corrupt history without modifying it', t => {
   const directory = createDirectory(t);
   const historyDirectory = path.join(directory, '.trun');
   const historyPath = path.join(historyDirectory, 'history.json');
   fs.mkdirSync(historyDirectory);
   fs.writeFileSync(historyPath, '{invalid');
   writeConfig(directory, `
version: 1
tasks: {}
`);

   const historyBefore = fs.readFileSync(historyPath, 'utf8');
   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Execution history/);
   assert.match(result.stdout, /Invalid execution history/);
   assert.equal(fs.readFileSync(historyPath, 'utf8'), historyBefore);
});

test('reports inaccessible history as an error', t => {
   const directory = createDirectory(t);
   const historyDirectory = path.join(directory, '.trun');
   fs.mkdirSync(path.join(historyDirectory, 'history.json'), { recursive: true });
   writeConfig(directory, `
version: 1
tasks: {}
`);

   const result = runDoctor(directory);

   assert.equal(result.status, 1);
   assert.match(result.stdout, /FAIL Execution history/);
});
