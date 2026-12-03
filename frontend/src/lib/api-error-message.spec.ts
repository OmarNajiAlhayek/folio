import { describe, expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { jsx } from 'react/jsx-runtime';
import { NextIntlClientProvider } from 'next-intl';
import { ApiError } from '@/lib/api-response';
import { useApiErrorMessages } from '@/lib/use-api-error-messages';
import ar from '../../messages/ar.json';
import en from '../../messages/en.json';
import {
  getApiErrorKind,
  isCsrfApiError,
  isUserFacingApiMessage,
  resolveApiErrorMessage,
} from '@/lib/api-error-message';

const MESSAGES = {
  tooManyRequests: 'Slow down.',
  notFound: 'Missing.',
  unauthorized: 'Sign in.',
  invalidCredentials: 'Wrong login.',
  forbidden: 'Denied.',
  badRequest: 'Invalid.',
  serverError: 'Server broke.',
  networkError: 'Offline.',
  orcidSignInRequired: 'Sign in with ORCID.',
};

describe('resolveApiErrorMessage', () => {
  it('maps 429 to tooManyRequests', () => {
    const msg = resolveApiErrorMessage(
      new ApiError(
        'ThrottlerException: Too Many Requests',
        'TOO_MANY_REQUESTS',
        429,
      ),
      'fallback',
      MESSAGES,
    );
    expect(msg).toBe('Slow down.');
  });

  it('maps 404 to notFound', () => {
    const msg = resolveApiErrorMessage(
      new ApiError('Submission not found', 'NOT_FOUND', 404),
      'fallback',
      MESSAGES,
    );
    expect(msg).toBe('Missing.');
  });

  it('keeps user-facing validation messages', () => {
    const msg = resolveApiErrorMessage(
      new ApiError('Title is required', 'VALIDATION_ERROR', 400),
      'fallback',
      MESSAGES,
    );
    expect(msg).toBe('Title is required');
  });

  it('maps login failure to translated invalidCredentials', () => {
    const msg = resolveApiErrorMessage(
      new ApiError('Invalid email or password', 'UNAUTHORIZED', 401),
      'Login failed',
      MESSAGES,
    );
    expect(msg).toBe('Wrong login.');
  });

  it('maps generic Unauthorized to translated copy', () => {
    const msg = resolveApiErrorMessage(
      new ApiError('Unauthorized', 'UNAUTHORIZED', 401),
      'fallback',
      MESSAGES,
    );
    expect(msg).toBe('Sign in.');
  });

  it('uses fallback for unknown errors', () => {
    expect(resolveApiErrorMessage(new Error('x'), 'fallback', MESSAGES)).toBe(
      'fallback',
    );
  });

  it('uses fallback for CONSTRUCTOR_IMPORT_NO_CONTENT instead of English API text', () => {
    const msg = resolveApiErrorMessage(
      new ApiError(
        'No recognizable content was found in this Word file.',
        'CONSTRUCTOR_IMPORT_NO_CONTENT',
        400,
      ),
      'محتوى غير معروف',
      MESSAGES,
    );
    expect(msg).toBe('محتوى غير معروف');
  });

  it('uses fallback for AI_SERVICE_UNAVAILABLE instead of English API text', () => {
    const msg = resolveApiErrorMessage(
      new ApiError(
        'AI keyword suggestion service is not configured',
        'AI_SERVICE_UNAVAILABLE',
        400,
      ),
      'الذكاء الاصطناعي غير مفعّل',
      MESSAGES,
    );
    expect(msg).toBe('الذكاء الاصطناعي غير مفعّل');
  });

  it('uses fallback for CSRF errors instead of raw message', () => {
    const msg = resolveApiErrorMessage(
      new ApiError('Invalid or missing CSRF token', 'CSRF_TOKEN_INVALID', 403),
      'Could not update status',
      MESSAGES,
    );
    expect(msg).toBe('Could not update status');
  });

  it('uses codeMessages for submission incomplete errors instead of English API text', () => {
    const msg = resolveApiErrorMessage(
      new ApiError(
        'Provide a conflict-of-interest statement (or "None declared")',
        'SUBMISSION_INCOMPLETE_COI',
        400,
      ),
      'فشل الإرسال',
      MESSAGES,
      {
        SUBMISSION_INCOMPLETE_COI: 'أدخل بيان تعارض المصالح (أو «لا يوجد»).',
      },
    );
    expect(msg).toBe('أدخل بيان تعارض المصالح (أو «لا يوجد»).');
  });
});

describe('useApiErrorMessages', () => {
  const fallback = 'تعذّر حفظ التغييرات.';

  function renderMessage(locale: 'ar' | 'en', err: ApiError) {
    function Message() {
      const { resolve } = useApiErrorMessages();
      return jsx('p', { children: resolve(err, fallback) });
    }

    return renderToStaticMarkup(
      jsx(NextIntlClientProvider, {
        locale,
        messages: locale === 'ar' ? ar : en,
        timeZone: 'UTC',
        children: jsx(Message, {}),
      } satisfies ComponentProps<typeof NextIntlClientProvider>),
    );
  }

  it.each([
    [new ApiError('Access denied', 'FORBIDDEN', 403), ar.ApiErrors.forbidden],
    [
      new ApiError('Cannot access this submission', 'FORBIDDEN', 403),
      ar.ApiErrors.forbidden,
    ],
    [
      new ApiError('Session has expired', 'UNAUTHORIZED', 401),
      ar.ApiErrors.unauthorized,
    ],
    [
      new ApiError('Title is required', 'VALIDATION_ERROR', 400),
      ar.ApiErrors.badRequest,
    ],
    [
      new ApiError('Discussion not found', 'NOT_FOUND', 404),
      ar.ApiErrors.notFound,
    ],
    [new ApiError('Already exists', 'HTTP_ERROR', 409), fallback],
    [
      new ApiError(
        'Accept the invitation',
        'REVIEW_INVITATION_NOT_ACCEPTED',
        403,
      ),
      ar.ApiErrors.reviewInvitationNotAccepted,
    ],
    [
      new ApiError('File is larger than 25 MB', 'FILE_TOO_LARGE', 413),
      ar.ApiErrors.fileTooLarge,
    ],
    [
      new ApiError('Invalid or expired verification code', 'OTP_EXPIRED', 400),
      ar.ApiErrors.otpExpired,
    ],
  ])('localizes API error %s in Arabic', (err, expected) => {
    expect(renderMessage('ar', err)).toBe(`<p>${expected}</p>`);
  });

  it('keeps detailed validation messages for the English locale', () => {
    const err = new ApiError('Title is required', 'VALIDATION_ERROR', 400);
    expect(renderMessage('en', err)).toBe('<p>Title is required</p>');
  });
});

describe('isUserFacingApiMessage', () => {
  it('rejects throttler strings', () => {
    expect(
      isUserFacingApiMessage('ThrottlerException: Too Many Requests'),
    ).toBe(false);
  });

  it('rejects generic Unauthorized', () => {
    expect(isUserFacingApiMessage('Unauthorized')).toBe(false);
  });

  it('rejects CSRF strings', () => {
    expect(isUserFacingApiMessage('Invalid or missing CSRF token')).toBe(false);
  });

  it('rejects English AI not-configured strings', () => {
    expect(
      isUserFacingApiMessage('AI keyword suggestion service is not configured'),
    ).toBe(false);
  });
});

describe('isCsrfApiError', () => {
  it('detects CSRF_TOKEN_INVALID code', () => {
    expect(
      isCsrfApiError(
        new ApiError(
          'Invalid or missing CSRF token',
          'CSRF_TOKEN_INVALID',
          403,
        ),
      ),
    ).toBe(true);
  });
});

describe('getApiErrorKind', () => {
  it('detects rate limit', () => {
    expect(getApiErrorKind(new ApiError('x', 'TOO_MANY_REQUESTS', 429))).toBe(
      'rateLimit',
    );
  });
});
