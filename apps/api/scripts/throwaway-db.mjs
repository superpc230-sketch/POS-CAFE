/**
 * Pengaman untuk tes: database yang akan DIKOSONGKAN wajib bernama *_test atau *_e2e.
 * Mencegah tes tidak sengaja menghapus database produksi/staging karena salah alamat.
 */
export function assertThrowawayDatabase(url, envName) {
  if (!url) {
    throw new Error(
      `${envName} belum diisi. Contoh di apps/api/.env (file ini tidak masuk git): ${envName}=postgres://USER:PASSWORD@127.0.0.1:5432/pos_test`,
    );
  }
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/(_test|_e2e)$/.test(name)) {
    throw new Error(`Menolak mengosongkan database "${name}": nama database tes harus berakhiran _test atau _e2e.`);
  }
  return url;
}
