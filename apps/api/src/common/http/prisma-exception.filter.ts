import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';

/** Turns known database errors into clean HTTP responses instead of 500s. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Database');

  catch(err: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    switch (err.code) {
      case 'P2002':
        return res.status(HttpStatus.CONFLICT).json({ statusCode: 409, message: 'This record already exists' });
      case 'P2025':
        return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
      default:
        this.logger.error(`Unhandled database error ${err.code}`);
        return res.status(500).json({ statusCode: 500, message: 'Internal server error' });
    }
  }
}
