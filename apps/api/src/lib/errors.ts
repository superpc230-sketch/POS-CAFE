export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, fields?: Record<string, string>) => new AppError(400, code, message, fields);
export const unauthorized = (message = 'Silakan login terlebih dahulu.') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'Anda tidak punya izin untuk aksi ini.') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Data tidak ditemukan.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
