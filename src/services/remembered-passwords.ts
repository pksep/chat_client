interface StoredPassword {
  encryptionKey: CryptoKey;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
}

const databaseName = 'sep-chat-remembered-passwords';
const storeName = 'passwords';

function usePasswordStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1);
    let blocked = false;
    opening.onupgradeneeded = () => opening.result.createObjectStore(storeName);
    opening.onerror = () => reject(opening.error);
    opening.onblocked = () => {
      blocked = true;
      reject(new Error('Хранилище паролей занято'));
    };
    opening.onsuccess = () => {
      const database = opening.result;
      if (blocked) {
        database.close();
        return;
      }
      try {
        const transaction = database.transaction(storeName, mode);
        const request = operation(transaction.objectStore(storeName));
        transaction.oncomplete = () => {
          database.close();
          resolve(request.result);
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error ?? request.error);
        };
      } catch (error) {
        database.close();
        reject(error);
      }
    };
  });
}

export async function readRememberedPassword(
  account: string
): Promise<string | null> {
  const saved: StoredPassword | undefined = await usePasswordStore(
    'readonly',
    store => store.get(account)
  );
  if (!saved) return null;
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: saved.iv,
      additionalData: new TextEncoder().encode(account)
    },
    saved.encryptionKey,
    saved.ciphertext
  );
  return new TextDecoder().decode(plaintext);
}

export async function saveRememberedPassword(
  account: string,
  password: string | null
): Promise<void> {
  if (password === null) {
    await usePasswordStore('readwrite', store => store.delete(account));
    return;
  }

  const encryptionKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(account) },
    encryptionKey,
    encoder.encode(password)
  );
  const record: StoredPassword = { encryptionKey, iv: iv.buffer, ciphertext };
  await usePasswordStore('readwrite', store => store.put(record, account));
}
