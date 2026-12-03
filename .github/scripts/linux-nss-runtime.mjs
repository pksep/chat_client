import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function linuxNssAppImageFiles() {
  const files = execFileSync('dpkg-query', ['-L', 'libnss3'], {
    encoding: 'utf8'
  })
    .split('\n')
    .filter(file => /^\/usr\/lib\/(?:[^/]+\/)+[^/]+\.(so|chk)$/.test(file));
  const required = ['libnss3.so', 'libsoftokn3.so', 'libfreeblpriv3.so'];
  for (const name of required) {
    if (!files.some(file => path.basename(file) === name))
      throw new Error(`В libnss3 не найден ${name}`);
  }
  // NSS загружает криптомодули через dlopen: linuxdeploy не видит их в ldd.
  return Object.fromEntries(
    files.map(file => {
      if (!existsSync(file)) throw new Error(`Не найден модуль NSS ${file}`);
      return [`usr/lib/${path.basename(file)}`, file];
    })
  );
}
