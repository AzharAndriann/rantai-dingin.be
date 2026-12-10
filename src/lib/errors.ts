export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function required<T>(value: T | null | undefined, message = 'Data tidak ditemukan.'): T {
  if (value == null) throw new ApiError(404, message);
  return value;
}
