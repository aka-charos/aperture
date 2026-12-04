/**
 * Job chain OpenAPI schemas. Bodies are checked here for shape; what makes a
 * chain storable (known jobs, no repeats, no manual-only job on a schedule) is
 * rules.ts `chainProblem`, and the schedule fields are scheduleInput.ts.
 */

const idParams = {
  type: 'object' as const,
  properties: {
    id: { type: 'string' as const, format: 'uuid', description: 'Chain id' },
  },
  required: ['id'] as string[],
}

const stepSchema = {
  type: 'object' as const,
  additionalProperties: false,
  properties: {
    job: { type: 'string' as const, minLength: 1, maxLength: 100, description: 'A job name from the jobs catalogue' },
    onFailure: {
      type: 'string' as const,
      enum: ['stop', 'continue'],
      description: 'What a failure of this step does: stop the chain, or carry on with the next step. A cancelled step always stops it.',
    },
  },
  required: ['job', 'onFailure'] as string[],
}

const nullableInteger = (description: string) => ({
  anyOf: [{ type: 'null' as const }, { type: 'integer' as const }],
  description,
})

const chainFields = {
  name: { type: 'string' as const, maxLength: 200, description: 'What the chain is called' },
  steps: {
    type: 'array' as const,
    maxItems: 50,
    items: stepSchema,
    description: 'Jobs in the order they run; each starts when the one before it ends',
  },
  scheduleType: {
    type: 'string' as const,
    enum: ['daily', 'weekly', 'biweekly', 'interval', 'manual'],
    description: 'When the chain runs on its own: the same choices as a job schedule',
  },
  scheduleHour: nullableInteger('Hour to run (0-23), for daily, weekly and biweekly'),
  scheduleMinute: nullableInteger('Minute to run (0-59)'),
  scheduleDaysOfWeek: {
    anyOf: [{ type: 'null' as const }, { type: 'array' as const, items: { type: 'integer' as const } }],
    description: 'Weekly: every day it runs on (0=Sunday). Biweekly keeps the first.',
  },
  scheduleIntervalHours: nullableInteger('Interval in hours: 1, 2, 3, 4, 6, 8 or 12'),
  scheduleIntervalMinutes: nullableInteger('Sub-hour interval: 15 or 30'),
  isEnabled: { type: 'boolean' as const, description: 'Whether the schedule fires. Run now works either way.' },
}

const listChains = {
  tags: ['jobs'],
  summary: 'List job chains',
  description:
    'Every job chain with its schedule and next run, order advice, and its running or newest run with each step’s state. Also the starting templates the console offers. Admin only.',
}

const createChain = {
  tags: ['jobs'],
  summary: 'Create a job chain',
  description: 'Save a new chain: jobs that run one after another, on a schedule or from Run now.',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: chainFields,
    required: ['name', 'steps', 'scheduleType'] as string[],
  },
}

const updateChain = {
  tags: ['jobs'],
  summary: 'Update a job chain',
  description:
    'Change a chain. Fields left out keep their value. A schedule is replaced whole, so schedule fields come with scheduleType. A body of only isEnabled: false is accepted even on a chain whose steps no longer fit the jobs catalogue. A running chain finishes on the steps it started with.',
  params: idParams,
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: chainFields,
  },
}

const deleteChain = {
  tags: ['jobs'],
  summary: 'Delete a job chain',
  description: 'Delete a chain and its run history. A running chain must be stopped first.',
  params: idParams,
}

const runChain = {
  tags: ['jobs'],
  summary: 'Run a job chain now',
  description: 'Start the chain in the background and answer 202 with the run id. Its steps run as manual runs.',
  params: idParams,
}

const stopChain = {
  tags: ['jobs'],
  summary: 'Stop a running job chain',
  description:
    'No further step starts, and the step the chain started itself is cancelled. A run of the job the chain joined (started by someone else) keeps going.',
  params: idParams,
}

const chainRuns = {
  tags: ['jobs'],
  summary: 'Job chain run history',
  description: 'A chain’s runs, newest first, with each step’s outcome.',
  params: idParams,
  querystring: {
    type: 'object' as const,
    properties: {
      limit: { type: 'integer' as const, minimum: 1, maximum: 50, default: 20 },
    },
  },
}

const checkChain = {
  tags: ['jobs'],
  summary: 'Check a job chain draft',
  description:
    'What would stop the draft being saved, and which steps come before jobs whose output they read. Writes nothing.',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      name: chainFields.name,
      steps: chainFields.steps,
      scheduleType: chainFields.scheduleType,
    },
    required: ['steps', 'scheduleType'] as string[],
  },
}

export const chainSchemas = {
  listChains,
  createChain,
  updateChain,
  deleteChain,
  runChain,
  stopChain,
  chainRuns,
  checkChain,
}
