import { cp, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'

const buildDirectory = process.env.SPLIIT_TEST_BUILD_DIR ?? '.next'
const standalone = path.join(buildDirectory, 'standalone')
await mkdir(path.join(standalone, buildDirectory), { recursive: true })
await Promise.all([
  cp('public', path.join(standalone, 'public'), { recursive: true }),
  cp(
    path.join(buildDirectory, 'static'),
    path.join(standalone, buildDirectory, 'static'),
    {
      recursive: true,
    },
  ),
  // Runtime configuration comes from the launching environment.
  rm(path.join(standalone, '.env'), { force: true }),
  rm(path.join(standalone, '.env.production'), { force: true }),
])
