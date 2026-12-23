const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const cliPath = path.resolve(__dirname, '../src/index.js');

function createDirectory(t) {
   const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'trun-test-'));

   t.after(() => {
      fs.rmSync(directory, { recursive: true, force: true });
   });

   return directory;
}

function writeConfig(directory, tasks) {
   fs.writeFileSync(
      path.join(directory, 'trun.yml'),
      `version: 1\n\ntasks:\n${tasks}\n`
   );
}

function runGraph(directory) {
   return spawnSync(process.execPath, [cliPath, 'graph'], {
      cwd: directory,
      encoding: 'utf8'
   });
}

test('displays a dependency chain in dependency-first order', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   deploy:
      command: echo
      dependsOn: [test]
   test:
      command: echo
      dependsOn: [build]
   build:
      command: echo
      dependsOn: [install]
   install:
      command: echo
`);

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.ok(result.stdout.indexOf('install (independent)') < result.stdout.indexOf('build <- install'));
   assert.ok(result.stdout.indexOf('build <- install') < result.stdout.indexOf('test <- build'));
   assert.ok(result.stdout.indexOf('test <- build') < result.stdout.indexOf('deploy <- test'));
});

test('displays branches and lists a shared dependency only once', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   base:
      command: echo
   build:
      command: echo
      dependsOn: [base]
   lint:
      command: echo
      dependsOn: [base]
   package:
      command: echo
      dependsOn: [build, lint]
`);

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /build <- base/);
   assert.match(result.stdout, /lint <- base/);
   assert.match(result.stdout, /package <- build, lint/);
   assert.equal((result.stdout.match(/^base \(independent\)$/gm) || []).length, 1);
});

test('displays multiple direct dependencies', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   compile:
      command: echo
   test:
      command: echo
   release:
      command: echo
      dependsOn: [compile, test]
`);

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /release <- compile, test/);
});

test('marks independent tasks', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   docs:
      command: echo
   format:
      command: echo
`);

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /docs \(independent\)/);
   assert.match(result.stdout, /format \(independent\)/);
});

test('handles an empty workflow', t => {
   const directory = createDirectory(t);

   writeConfig(directory, '   {}');

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.match(result.stdout, /No tasks found/);
});

test('reports when no configuration file is present', t => {
   const directory = createDirectory(t);

   const result = runGraph(directory);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /No configuration file found/);
});

test('reports invalid configuration', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   build:
      command: echo
      condition: unknown
`);

   const result = runGraph(directory);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /Invalid configuration/);
});

test('reports missing dependencies', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   build:
      command: echo
      dependsOn: [missing]
`);

   const result = runGraph(directory);

   assert.equal(result.status, 1);
   assert.match(
      result.stderr,
      /Task "build" depends on "missing", which does not exist/
   );
});

test('reports circular dependencies', t => {
   const directory = createDirectory(t);

   writeConfig(directory, `
   build:
      command: echo
      dependsOn: [test]
   test:
      command: echo
      dependsOn: [build]
`);

   const result = runGraph(directory);

   assert.equal(result.status, 1);
   assert.match(result.stderr, /Circular dependency detected/);
});

test('does not execute tasks or modify configuration or history', t => {
   const directory = createDirectory(t);
   const markerPath = path.join(directory, 'task-ran');
   const config = `
version: 1

tasks:
   build:
      command: ${JSON.stringify(process.execPath)}
      args: ["-e", ${JSON.stringify(
         `require('fs').writeFileSync(${JSON.stringify(markerPath)}, 'ran')`
      )}]
`;

   fs.writeFileSync(path.join(directory, 'trun.yml'), config);

   const result = runGraph(directory);

   assert.equal(result.status, 0);
   assert.equal(fs.readFileSync(path.join(directory, 'trun.yml'), 'utf8'), config);
   assert.equal(fs.existsSync(markerPath), false);
   assert.equal(fs.existsSync(path.join(directory, '.trun')), false);
});
