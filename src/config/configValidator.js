
const fs = require('fs');
const path = require('path');
const { z } = require('zod');

const settingsSchema = z.object({
   maxParallel: z.number().int().positive().default(3),
   defaultTimeout: z.number().int().positive().default(60000),
   retries: z.number().int().nonnegative().default(0)
}).strict().default({});

const taskSchema = z.object({
   command: z.string().min(1),
   args: z.array(z.string()).default([]),
   cwd: z.string().optional(),
   condition: z.enum(['success', 'failure', 'always']).optional(),
   dependsOn: z.array(z.string()).default([]),
   tags: z.array(z.string().min(1)).default([]),
   env: z.record(z.string()).optional(),
   timeout: z.number().int().positive().optional(),
   retries: z.number().int().nonnegative().optional()
}).strict();

const configSchema = z.object({
   version: z.literal(1),
   env: z.record(z.string()).optional(),
   settings: settingsSchema,
   tasks: z.record(taskSchema).default({})
}).strict();

function validateConfigSchema(config) {
   const result = configSchema.safeParse(config);

   if (!result.success) {
      const errors = result.error.issues.map(issue => {
         const field = issue.path.join('.') || 'configuration';
         return `${field}: ${issue.message}`;
      });

      throw new Error(`Invalid configuration:\n${errors.join('\n')}`);
   }

   return result.data;
}

function validateTaskWorkingDirectories(config, configDirectory = process.cwd()) {
   for (const [taskName, task] of Object.entries(config.tasks)) {
      if (task.cwd === undefined) {
         continue;
      }

      const workingDirectory = path.resolve(configDirectory, task.cwd);
      let stats;

      try {
         stats = fs.statSync(workingDirectory);
      } catch (error) {
         if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
            throw new Error(
               `Invalid configuration:\nTask "${taskName}" cwd "${task.cwd}" does not exist.`
            );
         }

         throw new Error(
            `Invalid configuration:\nTask "${taskName}" cwd "${task.cwd}" could not be accessed: ${error.message}`
         );
      }

      if (!stats.isDirectory()) {
         throw new Error(
            `Invalid configuration:\nTask "${taskName}" cwd "${task.cwd}" is not a directory.`
         );
      }
   }

   return true;
}

function validateConfig(config, configDirectory = process.cwd()) {
   const validatedConfig = validateConfigSchema(config);
   validateTaskWorkingDirectories(validatedConfig, configDirectory);

   return validatedConfig;
}

module.exports = {
   validateConfig,
   validateConfigSchema,
   validateTaskWorkingDirectories
};
