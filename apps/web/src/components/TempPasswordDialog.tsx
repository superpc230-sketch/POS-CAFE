import { useState } from 'react';
import type { TemporaryCredentialResponse } from '@pos/shared';
import { Alert, Button, Modal } from './ui';

/** Password sementara hanya ditampilkan SEKALI. Server tidak menyimpannya dalam bentuk asli. */
export function TempPasswordDialog({ result, onClose }: { result: TemporaryCredentialResponse | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      open={!!result}
      title="Password sementara"
      onClose={() => {
        setCopied(false);
        onClose();
      }}
      dismissable={false}
      footer={
        <Button
          variant="primary"
          onClick={() => {
            setCopied(false);
            onClose();
          }}
        >
          Sudah saya catat
        </Button>
      }
    >
      {result && (
        <div className="stack">
          <p>
            Berikan data ini langsung kepada <strong>{result.user.displayName}</strong>:
          </p>
          <dl className="cred">
            <dt>Username</dt>
            <dd>{result.user.username}</dd>
            <dt>Password sementara</dt>
            <dd className="cred-secret">{result.temporaryPassword}</dd>
          </dl>
          <Button
            icon="copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.temporaryPassword);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? 'Tersalin' : 'Salin password'}
          </Button>
          <Alert tone="warning" title="Hanya ditampilkan sekali">
            Setelah jendela ini ditutup, password ini tidak bisa dilihat lagi. Saat login pertama, pemilik akun wajib membuat password sendiri. Jangan kirim lewat grup chat.
          </Alert>
        </div>
      )}
    </Modal>
  );
}
