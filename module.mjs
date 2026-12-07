import { appRoot } from '@prisma/composer';
import { variable } from '@prisma/composer-prisma-cloud';
import { postgres } from '@prisma/composer-prisma-cloud/orm';
import service, { contract } from './src/service.mts';

export default appRoot('final-capstone-back-end', ({ provision }) => {
  const sessionSecret = provision(variable.secret({ name: 'SESSION_SECRET' })); // Signs the JWTs the API hands out at login and signup.
  provision(service, {
    deps: {
      db: provision(postgres({ name: 'db', contract, config: './prisma.config.ts' })),
    },
    input: { sessionSecret },
  });
});
