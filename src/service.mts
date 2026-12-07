import { compute } from '@prisma/composer-prisma-cloud';
import { dataContract, postgres } from '@prisma/composer-prisma-cloud/orm';
import nodeBuild from '@prisma/composer/node';
import { secretString } from '@prisma/composer/arktype';
import { type } from 'arktype';
import contractJson from './prisma/contract.json' with { type: 'json' };
import type { Contract } from './prisma/contract.js';

export const contract = dataContract<Contract>(contractJson);

const api = compute({
  name: 'api',
  deps: { db: postgres(contract) },
  input: type({ sessionSecret: secretString() }),
  build: nodeBuild({
    module: import.meta.url,
    dir: '../build',
    entry: 'server.mjs',
    dependencies: 'external',
  }),
});

export default api;
