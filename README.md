# Trun

Trun (`@mkhalfadel/trun`) is a developer-focused workflow automation CLI. Define tasks and their relationships in a YAML file, then run them with dependency-aware ordering, controlled parallelism, retries, and execution history.

## Features

- Define command-line tasks in `trun.yml` or `trun.yaml`.
- Sequence dependent tasks and run independent tasks in parallel.
- Set per-workflow and per-task timeouts, retries, environments, and working directories.
- Control task execution with success, failure, and always conditions.
- Select tagged tasks, rerun failures from the latest workflow, preview plans, or watch project files.
- Inspect dependencies, validate configuration, and diagnose common setup problems.
- Review local execution history and task statuses.

## Requirements

- Node.js 20 or later.
- npm, for installing Trun or its dependencies.

## Installation

The package is published on npm. Install the `trun` executable globally:

```sh
npm install --global @mkhalfadel/trun
```

Confirm the installation:

```sh
trun --version
trun --help
```

You can also run it without a global install:

```sh
npx @mkhalfadel/trun --help
```

## Quick start

In the directory where you want to define a workflow:

```sh
trun init
```

This creates `trun.yml` with an empty task list. Add a task:

```yaml
version: 1

tasks:
  hello:
    command: node
    args: ["-e", "console.log('Hello from Trun')"]
```

Validate the file and run the workflow:

```sh
trun validate
trun run
```

Trun discovers `trun.yml` first, then `trun.yaml`, in the current working directory. Commands should be run from the project directory containing that file.

## YAML configuration

The configuration is a YAML object with a required version and an optional workflow environment, settings object, and task map. Unknown fields are rejected.

```yaml
version: 1

env:
  APP_MODE: development

settings:
  maxParallel: 3
  defaultTimeout: 60000
  retries: 0

tasks:
  task-name:
    command: node
    args: ["-e", "console.log('Task')"]
    cwd: .
    dependsOn: []
    condition: success
    tags: []
    env:
      TASK_MODE: local
    timeout: 30000
    retries: 1
```

### Top-level fields

| Field | Type | Required | Default / behavior |
| --- | --- | --- | --- |
| `version` | integer literal `1` | Yes | Only version `1` is supported. |
| `env` | map of string keys to string values | No | Added to each task's environment, unless overridden at task level. |
| `settings` | object | No | `maxParallel: 3`, `defaultTimeout: 60000`, and `retries: 0`. |
| `tasks` | map of task names to task objects | No | Empty task map when omitted. |

### Workflow settings

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `maxParallel` | positive integer | `3` | Maximum number of tasks running at once. |
| `defaultTimeout` | positive integer (milliseconds) | `60000` | Default timeout for each task. |
| `retries` | non-negative integer | `0` | Number of retry attempts after the initial attempt, unless a task overrides it. |

### Task fields

Each task requires `command`. All other task fields are optional.

| Field | Type | Default / behavior |
| --- | --- | --- |
| `command` | non-empty string | Executable to start. It is launched directly, without a shell. |
| `args` | array of strings | `[]`; passed as separate command-line arguments. |
| `cwd` | string | Current working directory when omitted. When set, it must resolve to an existing directory relative to the configuration file's directory (or be an absolute path). |
| `dependsOn` | array of task names | `[]`; all listed dependencies must exist and finish before this task is considered. |
| `condition` | `success`, `failure`, or `always` | `success`. Describes the dependency outcome required to run this task. |
| `tags` | array of non-empty strings | `[]`; used by `trun run --tag`. |
| `env` | map of string keys to string values | Inherits process and workflow environment, then overrides matching values. |
| `timeout` | positive integer (milliseconds) | Uses the workflow default timeout. |
| `retries` | non-negative integer | Uses the workflow retry default. |

The fields and nested settings are strict: misspelled or unsupported configuration fields cause validation to fail. The task working directory is checked for existence during validation.

## Configuration examples

### Basic workflow

```yaml
version: 1

settings:
  maxParallel: 2
  defaultTimeout: 60000

tasks:
  greet:
    command: node
    args: ["-e", "console.log('Hello from Trun')"]
```

### Dependent tasks

`dependsOn` lists the task names that must finish successfully before a default (`success`) task can run. Both `lint` and `test` wait for `install`; `package` waits for both.

```yaml
version: 1

settings:
  maxParallel: 2

tasks:
  install:
    command: npm
    args: ["install"]

  lint:
    command: npm
    args: ["run", "lint"]
    dependsOn: [install]

  test:
    command: npm
    args: ["test"]
    dependsOn: [install]

  package:
    command: npm
    args: ["run", "build"]
    dependsOn: [lint, test]
```

### Environment variables

Workflow variables apply to all tasks; task variables override variables with the same name. The environment inherited from the Trun process is preserved unless overridden.

```yaml
version: 1

env:
  GREETING: Hello

tasks:
  greet:
    command: node
    args:
      - -e
      - "console.log(process.env.GREETING + ' ' + process.env.TARGET)"
    env:
      TARGET: developer
```

You can also load a file at run time:

```dotenv
GREETING=Hello
TARGET=developer
```

Save it as `local.env`, then run:

```sh
trun run --env-file local.env
```

Trun's env-file parser accepts blank lines, full-line comments beginning with `#`, and `KEY=VALUE` entries. Keys must match `[A-Za-z_][A-Za-z0-9_]*`. Matching single or double quotes around the entire value are removed. Values may contain `=`; inline comments and variable expansion are not interpreted. Use strings for values in YAML.

Environment precedence, from lowest to highest, is: the Trun process environment, `--env-file`, top-level `env`, then task-level `env`. The env file is resolved relative to the current working directory.

### Conditions and tags

```yaml
version: 1

tasks:
  build:
    command: npm
    args: ["run", "build"]
    tags: [ci, release]

  deploy:
    command: npm
    args: ["run", "deploy"]
    dependsOn: [build]
    condition: success
    tags: [release]

  notify-on-failure:
    command: node
    args: ["-e", "console.log('A dependency did not succeed')"]
    dependsOn: [deploy]
    condition: failure
    tags: [release]

  cleanup:
    command: node
    args: ["-e", "console.log('Cleanup')"]
    dependsOn: [deploy]
    condition: always
    tags: [release]
```

Run tasks tagged `release` and include their dependencies with:

```sh
trun run --tag release
```

`success` requires every dependency to succeed. `failure` requires at least one dependency not to succeed (a failed or skipped dependency); `always` does not require successful dependencies. Conditions are evaluated after all dependencies have reached a final state. A `failure` condition on a task with no dependencies does not match.

## Workflow execution

### Dependencies and execution order

Trun validates that every name in `dependsOn` exists and that the dependency graph contains no cycles. A task is eligible only after all of its dependencies have completed. A task without dependencies is independent and can be scheduled with other ready tasks.

Selecting a task by name runs that task and its transitive dependencies:

```sh
trun run package
```

The `--tag` and `--only-failed` selections likewise include dependencies of each selected task. Tasks not selected are not run.

### Parallel execution

Independent ready tasks can run concurrently up to `settings.maxParallel` or the `--max-parallel` command-line override. Tasks that depend on each other remain ordered. With the default behavior, after a task fails, Trun finishes tasks already running but does not start additional tasks whose condition is `success`. Use `--continue-on-error` to continue starting independent success-conditioned tasks after a failure. Tasks whose dependencies failed or were skipped still do not satisfy the default `success` condition.

### Retries and timeouts

Retries count additional attempts after the first. A task's `retries` overrides `settings.retries`; otherwise Trun defaults to zero retries. A task's `timeout` overrides the workflow default, which can in turn be set with `--timeout`. Task-level timeout and retry values remain in force when command-line defaults are provided.

When a task exceeds its timeout, Trun sends `SIGTERM`; if the process has not exited after one second, Trun sends `SIGKILL`. A timeout is a failed attempt and can be retried.

### Task tags

`tags` is a list of non-empty strings on each task. `trun run --tag <tag>` selects all tasks with that exact tag, plus their dependencies. Tags are selection labels; they do not automatically add tags to dependencies. A tag that matches no task is an error. `--tag` cannot be combined with a task name or `--only-failed`.

### Conditions and failures

The default condition is `success`. If a dependency fails, default-conditioned dependents are skipped. A failure in a task still makes the overall workflow unsuccessful even if a later `failure` or `always` task succeeds.

### Watch mode

`trun run --watch` starts the workflow once, then reruns it after changes under the current project directory. It recursively watches project directories except `.git`, `node_modules`, and `.trun`, and debounces bursts of changes. If a change happens while a workflow is running, Trun queues a rerun rather than overlapping executions. A workflow failure does not stop watch mode; later changes can trigger another run. An env file supplied with `--env-file` is watched too, including when it is outside the project directory.

Stop watch mode with Ctrl-C. `--watch` cannot be combined with `--dry-run`.

## Execution history and status

Actual workflow runs are appended to `.trun/history.json` in the current working directory. Each record includes an execution ID, start time, duration, overall success, and task statuses (`success`, `failed`, or `skipped`). Task records include duration and attempt counts; errors are recorded when available. Dry runs do not execute tasks or write history.

History is local to the project directory and can be inspected with `trun history` or `trun status`. `trun clean` deletes only the `history.json` file after confirmation (unless `--force` is given). The `.trun/` directory is ignored by this repository's `.gitignore`; add an equivalent ignore rule to projects using Trun if history should remain untracked.

## Commands

Run commands from the directory containing the Trun configuration. Use `trun <command> --help` for CLI help. Commander also provides `-h, --help` for commands and `-v, --version` for the installed CLI.

### `trun help [command]`

Display general help or help for a specific command.

```sh
trun help
trun help run
```

### `trun init`

Create a starter `trun.yml` in the current directory.

```sh
trun init
```

Takes no arguments or options. It refuses to overwrite an existing `trun.yml` or `trun.yaml`.

### `trun validate`

Parse and validate the discovered configuration, task working directories, and dependency graph.

```sh
trun validate
```

Takes no arguments or options. Reports invalid YAML, schema errors, missing dependencies, cycles, and invalid task working directories with a non-zero exit status.

### `trun doctor`

Run read-only checks for the current Trun project.

```sh
trun doctor
```

Takes no arguments or options. Reports configuration discovery/loading/schema, task directories, dependencies, command availability, and history readability. It does not execute task commands or modify project configuration or history. It checks task executables using the process environment plus configured workflow and task environment variables; it does not accept `--env-file`. The command exits unsuccessfully if any check fails; warnings alone do not fail it.

### `trun graph`

Display tasks in dependency-first order and show each task's direct dependencies.

```sh
trun graph
```

Takes no arguments or options. Does not execute tasks.

### `trun list`

List configured task names, commands, working directories, and dependencies.

```sh
trun list
```

Takes no arguments or options.

### `trun show <task>`

Display the configuration summary for one task, including its command, arguments, directory, effective timeout and retries, dependencies, and task environment.

```sh
trun show build
```

Requires a configured task name; no additional options are defined.

### `trun create <task>`

Interactively add a task to the configuration.

```sh
trun create release
```

The task name may contain letters, numbers, hyphens, and underscores. The prompts collect a command, space-separated arguments, working directory, dependencies selected from existing tasks, timeout, and retry count. It rejects duplicate names and validates the resulting configuration before writing it. There are no additional CLI options.

### `trun delete <task>`

Interactively remove a task from the configuration.

```sh
trun delete release
```

Requires an existing task name and confirmation. A task cannot be deleted while other tasks depend on it. There are no additional CLI options.

### `trun run [task]`

Run the full workflow, or the named task and its dependencies.

```sh
trun run
trun run build
```

| Option | Purpose and behavior |
| --- | --- |
| `--dry-run` | Print an execution plan grouped by available parallel slots; do not execute commands or save history. |
| `--watch` | Run initially and rerun after watched project or env-file changes. Cannot be combined with `--dry-run`. |
| `--only-failed` | Rerun failed tasks from the latest saved execution and their dependencies. Errors if there is no history or the latest execution has no failed tasks. Cannot be combined with a task name or `--tag`. |
| `--tag <tag>` | Run all tasks with this tag and their dependencies. Cannot be combined with a task name or `--only-failed`. |
| `--env-file <path>` | Load `KEY=VALUE` environment variables from a file, resolved relative to the current working directory. |
| `--verbose` | Display task starts, commands, directories, attempts, and results with task labels. |
| `--continue-on-error` | Continue starting independent tasks after a failure. The overall run still fails if any task fails. |
| `--max-parallel <number>` | Override the configured concurrency limit. Must be a positive integer. |
| `--timeout <milliseconds>` | Override the default task timeout. Must be a positive integer; a task's own `timeout` takes precedence. |

Examples:

```sh
trun run --dry-run
trun run --max-parallel 4 --verbose
trun run --timeout 120000
trun run --env-file local.env
trun run --only-failed
trun run --tag ci
trun run --watch
```

Tasks are started directly, without a shell. Set `command` to the executable and pass each argument as an individual string in `args`. Shell operators, quoting rules, and shell variable expansion are not applied by Trun. Child stdout and stderr are forwarded to the terminal.

### `trun history [id]`

List recent executions, filter by result, or display one execution's task details.

```sh
trun history
trun history --failed --limit 5
trun history --success
trun history <execution-id>
```

| Option / argument | Purpose and behavior |
| --- | --- |
| `[id]` | Display details for the exact execution ID. Cannot be combined with `--failed` or `--success`. |
| `--failed` | Show only failed executions. |
| `--success` | Show only successful executions. Cannot be combined with `--failed`. |
| `--limit <number>` | Show the latest N matching executions, newest first. Must be a positive integer; defaults to `10`. |

The history is read from `.trun/history.json` in the current directory. Listing filters do not alter it.

### `trun status`

Display the latest saved execution and each task's status.

```sh
trun status
```

Takes no arguments or options. If no history exists, reports that no execution history was found.

### `trun clean`

Delete the saved execution history file.

```sh
trun clean
trun clean --force
```

By default, prompts for confirmation. `--force` skips confirmation. It removes `.trun/history.json` only; it does not delete the whole `.trun` directory or other files.

## Errors and troubleshooting

- **No configuration found:** run `trun init` or check that the current directory contains `trun.yml` or `trun.yaml`.
- **Invalid configuration:** check indentation and YAML types; configuration fields are strict. For example, `args`, `dependsOn`, and `tags` must be arrays, and environment values must be strings.
- **Dependency validation fails:** check that every `dependsOn` name exists and that dependencies do not form a cycle.
- **Task working directory is invalid:** `cwd` must resolve to an existing directory. Relative values are based on the configuration file's directory.
- **Command fails to start:** verify `command` is installed and available in the environment. Trun starts it directly, not through a shell; shell built-ins, shell quoting, and shell operators are not interpreted.
- **Task times out or exits unsuccessfully:** inspect the task output, set a suitable `timeout`, or configure retries for transient failures.
- **Env file fails to load:** check that it is readable and that each non-comment, non-blank line uses a valid `KEY=VALUE` form. Parsing errors include the file and line.
- **History command reports invalid history:** `.trun/history.json` must contain valid Trun execution records. `trun doctor` checks whether it is readable and valid.
- **Need a non-executing check?** Use `trun validate` for configuration/dependencies and `trun doctor` for broader diagnostics. `trun graph` and `trun run --dry-run` also avoid task execution.

## Development

Clone the repository and install its dependencies:

```sh
git clone https://github.com/MkhalFadel/trun.git
cd trun
npm install
```

Use the source entry point while developing, or link the package to expose its declared `trun` executable:

```sh
node src/index.js --help
npm link
trun --help
```

The package currently has no build script; it runs the CommonJS JavaScript source directly.

## Tests

Run the test suite with Node's built-in test runner:

```sh
npm test
```

This invokes `node --test` and runs the tests under `tests/`.

## Contributing

Contributions and issue reports are welcome through the [GitHub repository](https://github.com/MkhalFadel/trun). For changes to behavior, include focused tests and run `npm test` before submitting.

## License

The package metadata declares the MIT license.