// Salidas estructuradas de cada rol (outputFormat del SDK / --json-schema del CLI).
const str = { type: 'string' };
const strs = { type: 'array', items: str };
const range = {
  type: 'object',
  properties: { path: str, start: { type: 'integer' }, end: { type: 'integer' } },
  required: ['path'],
  additionalProperties: false,
};
// Pedido de más potencia: el harness relanza una sola vez con el nivel `hard` del rol.
const needs_power = { type: 'string', description: 'only with status blocked: why this task needs a stronger model or more effort' };
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });

export const SCHEMAS = {
  planner: obj(
    {
      title: str,
      objective: str,
      needs_review: { type: 'boolean', description: 'true if requirements ambiguous, public API change or data schema change' },
      questions: { ...strs, description: 'blocking questions for the human; empty if none' },
      decisions: strs,
      tasks: {
        type: 'array',
        items: obj(
          {
            id: { type: 'string', pattern: '^T-\\d{3}$' },
            goal: str,
            files: { ...strs, description: 'production files to edit or create, max 5, repo-relative' },
            acceptance: strs,
            kind: { type: 'string', enum: ['behavior', 'mechanical'], description: 'behavior = new logic/branches/inputs/exposed surface; mechanical = config, rename, format' },
            sensitive: { type: 'boolean' },
            hard: { type: 'boolean', description: 'concurrency, crypto, binary parsing/protocols, non-trivial design' },
            constraints: strs,
          },
          ['id', 'goal', 'files', 'acceptance', 'kind', 'sensitive', 'hard'],
        ),
      },
    },
    ['title', 'objective', 'needs_review', 'questions', 'tasks'],
  ),
  dev: obj(
    {
      status: { type: 'string', enum: ['done', 'blocked'] },
      summary: str,
      changed: { type: 'array', items: range },
      unmet: { ...strs, description: 'acceptance items not met' },
      api_change: { type: 'boolean' },
      api_note: str,
      reason: str,
      needs_power,
    },
    ['status', 'changed', 'api_change'],
  ),
  qa: obj(
    {
      status: { type: 'string', enum: ['pass', 'fail', 'blocked'] },
      tests_new: { type: 'integer' },
      test_files: strs,
      failures: {
        type: 'array',
        items: obj(
          { name: str, kind: { type: 'string', enum: ['test-fail', 'prod-bug'] }, at: str, expected: str, actual: str, repro: str, suspect: str },
          ['name', 'kind', 'at'],
        ),
      },
      reason: str,
    },
    ['status', 'test_files'],
  ),
  debugger: obj(
    {
      status: { type: 'string', enum: ['fixed', 'escalate', 'blocked'] },
      cause: str,
      changed: { type: 'array', items: range },
      api_change: { type: 'boolean' },
      rotate: { type: 'array', items: obj({ kind: str, at: str }, ['kind', 'at']) },
      test_wrong: { type: 'boolean', description: 'true if the failing test itself is wrong' },
      reason: str,
      needs_power,
    },
    ['status', 'changed'],
  ),
  reviewer: obj(
    {
      findings: {
        type: 'array',
        items: obj({ path: str, line: { type: 'integer' }, issue: str }, ['path', 'line', 'issue']),
      },
    },
    ['findings'],
  ),
  documenter: obj(
    {
      status: { type: 'string', enum: ['done', 'skip', 'blocked'] },
      files: strs,
      reason: str,
    },
    ['status'],
  ),
};
