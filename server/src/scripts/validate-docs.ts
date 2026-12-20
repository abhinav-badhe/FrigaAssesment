import { Ajv } from 'ajv';
import SwaggerParser from '@apidevtools/swagger-parser';
import { fileURLToPath } from 'node:url';

const spec = await SwaggerParser.validate(
  fileURLToPath(new URL('../../openapi.yaml', import.meta.url)),
  { resolve: { external: false } },
);
const paths = Object.values(spec.paths ?? {});
const count = paths.reduce(
  (n, path) =>
    n +
    Object.keys(path ?? {}).filter((method) => ['get', 'patch', 'post'].includes(method)).length,
  0,
);
if (count !== 21) throw new Error('Expected 21 operations. Check the route inventory.');
const validator = new Ajv({ strict: false, validateFormats: false });
let examples = 0;
if (!('components' in spec)) throw new Error('OpenAPI 3 components required');
for (const [name, schema] of Object.entries(spec.components?.schemas ?? {})) {
  if ('example' in schema) {
    if (!validator.validate(schema, schema.example))
      throw new Error('Invalid OpenAPI example: ' + name);
    examples++;
  }
}
if (examples < 2) throw new Error('Missing incident request examples');
console.log('OpenAPI validated:', count, 'operations and', examples, 'examples');
