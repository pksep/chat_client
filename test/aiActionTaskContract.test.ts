import { expect, test } from 'bun:test';
import { erpCardIdentity } from '../src/services/aiActionTaskContract';

test('сохраняет ссылки разных карточек и группирует повторные обращения к одной', (): void => {
  const url = 'https://portal.example/baseproducts/detal/edit/false/123';

  expect(erpCardIdentity(url)).toBe(url);
  expect(erpCardIdentity(url + '/')).toBe(url);
  expect(erpCardIdentity(url + '9')).not.toBe(url);
  expect(erpCardIdentity(url.replace('detal', 'product'))).not.toBe(url);
});

test('различает файлы с одинаковым названием и узнаёт документ по его номеру', (): void => {
  const url = 'https://portal.example/filebase?';

  expect(erpCardIdentity(url + 'fileQ=before&fileId=41')).toBe(
    erpCardIdentity(url + 'fileId=41&fileQ=after')
  );
  expect(erpCardIdentity(url + 'fileQ=before&fileId=41')).not.toBe(
    erpCardIdentity(url + 'fileQ=before&fileId=42')
  );
  expect(erpCardIdentity(url + 'fileQ=before')).not.toBe(
    erpCardIdentity(url + 'fileQ=after')
  );
});

test('пропускает повреждённую или недопустимую ссылку из старой истории', (): void => {
  for (const value of [
    '',
    'неполный адрес',
    'https://portal.example/other',
    'https://portal.example/filebase?fileId=0&fileQ=a',
    'ftp://portal.example/cbed/edit/false/123'
  ]) {
    expect(erpCardIdentity(value)).toBeUndefined();
  }
});
