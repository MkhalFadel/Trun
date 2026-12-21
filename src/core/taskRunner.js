const { spawn } = require('child_process');
const path = require('path');

function getWorkingDirectory(task, configDirectory = process.cwd()) {
   return task.cwd !== undefined
      ? path.resolve(configDirectory, task.cwd)
      : process.cwd();
}

function logVerbose(options, message) {
   if (options.verbose) {
      console.log(`[${options.taskName}] ${message}`);
   }
}

function formatExitStatus(result) {
   if (result.signal) {
      return `Signal: ${result.signal}.`;
   }

   return `Exit code: ${result.code}.`;
}

function logAttemptResult(options, result) {
   const status = result.timedOut
      ? 'timed out'
      : result.success ? 'succeeded' : 'failed';

   logVerbose(
      options,
      `Result: ${status}. ${formatExitStatus(result)} Duration: ${result.duration}ms.`
   );
}

function runAttempt(task, timeout, configDirectory, workflowEnv) {
   return new Promise((resolve, reject) => {
      const startTime = Date.now();

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let timeoutTimer;
      let killTimer;

      const child = spawn(task.command, task.args, {
         cwd: getWorkingDirectory(task, configDirectory),
         env: {
            ...process.env,
            ...workflowEnv,
            ...task.env
         },
         stdio: ['ignore', 'pipe', 'pipe']
      });

      if (timeout) {
         timeoutTimer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');

            killTimer = setTimeout(() => {
               child.kill('SIGKILL');
            }, 1000);
         }, timeout);
      }

      child.stdout.on('data', data => {
         const output = data.toString();

         stdout += output;
         process.stdout.write(output);
      });

      child.stderr.on('data', data => {
         const output = data.toString();

         stderr += output;
         process.stderr.write(output);
      });

      child.on('error', error => {
         clearTimeout(timeoutTimer);
         clearTimeout(killTimer);

         reject(new Error(
            `Failed to start "${task.command}": ${error.message}`
         ));
      });

      child.on('close', (code, signal) => {
         clearTimeout(timeoutTimer);
         clearTimeout(killTimer);

         resolve({
            success: code === 0 && !timedOut,
            code,
            signal,
            stdout,
            stderr,
            duration: Date.now() - startTime,
            timedOut
         });
      });
   });
}

async function runTask(task, defaultTimeout, options = {}) {
   const retries = task.retries ?? options.defaultRetries ?? 0;
   const timeout = task.timeout ?? defaultTimeout;
   const configDirectory = options.configDirectory ?? process.cwd();
   const totalAttempts = retries + 1;

   logVerbose(options, `Command: ${[task.command, ...(task.args ?? [])].join(' ')}`);
   logVerbose(
      options,
      `Working directory: ${getWorkingDirectory(task, configDirectory)}`
   );

   let result;

   for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      logVerbose(options, `Attempt ${attempt} of ${totalAttempts}.`);

      result = await runAttempt(
         task,
         timeout,
         configDirectory,
         options.workflowEnv
      );

      logAttemptResult(options, result);

      if (result.success) {
         return {
            ...result,
            attempts: attempt
         };
      }

      if (attempt <= retries) {
         if (options.verbose) {
            logVerbose(options, `Retrying (${attempt}/${retries}).`);
         } else {
            console.log(`Task failed. Retrying (${attempt}/${retries})...`);
         }
      }
   }

   return {
      ...result,
      attempts: retries + 1
   };
}

module.exports = {
   runTask
};
