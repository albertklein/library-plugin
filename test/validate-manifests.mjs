import Ajv2020 from "ajv/dist/2020.js";
import { readFileSync } from "node:fs";

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const ajv = new Ajv2020({ allErrors: true });

export const validators = {};
for (const name of ["plugin", "mcp"]) {
  const schema = read(`./schemas/${name}.schema.json`);
  const validate = ajv.compile(schema);
  const filename = `${name}.json`;
  if (!validate(read(`../${filename}`))) {
    throw new Error(ajv.errorsText(validate.errors, { dataVar: filename, separator: "\n" }));
  }
  validators[name] = validate;
}
