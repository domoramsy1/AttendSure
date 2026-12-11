# AttendSure Backend - Common Exceptions
# File: D:\AttendSure\backend\common\exceptions.py

# D:\AttendSure\backend\common\exceptions.py

import logging
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DataError, IntegrityError, InterfaceError, OperationalError, close_old_connections
from django.db.models.deletion import ProtectedError, RestrictedError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)


class AppError(Exception):
    def __init__(self, error_code: str, message: str, status_code: int = 400):
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        super().__init__(message)


def _extract_first_error_message(detail_data) -> str:
    if isinstance(detail_data, str):
        return detail_data
    if isinstance(detail_data, list) and detail_data:
        return _extract_first_error_message(detail_data[0])
    if isinstance(detail_data, dict) and detail_data:
        first_key, first_val = next(iter(detail_data.items()))
        msg = _extract_first_error_message(first_val)
        if first_key in ("detail", "non_field_errors", "message", "error"):
            return msg
        return f"{str(first_key).replace('_', ' ').title()}: {msg}"
    return "Please check your input and try again."


def custom_exception_handler(exc, context):
    if isinstance(exc, AppError):
        return Response(
            {
                "ok": False,
                "error_code": exc.error_code,
                "message": exc.message,
                "detail": exc.message,
                "error": exc.message,
            },
            status=exc.status_code,
        )

    response = exception_handler(exc, context)
    if response is not None:
        raw_details = response.data
        readable = _extract_first_error_message(raw_details)
        response.data = {
            "ok": False,
            "error_code": "VALIDATION_ERROR",
            "message": readable,
            "detail": readable,
            "error": readable,
            "details": raw_details,
        }
        return response

    if isinstance(exc, DjangoValidationError):
        if hasattr(exc, "message_dict") and exc.message_dict:
            readable = _extract_first_error_message(exc.message_dict)
            raw_details = exc.message_dict
        elif hasattr(exc, "messages") and exc.messages:
            readable = " ".join(str(m) for m in exc.messages)
            raw_details = list(exc.messages)
        else:
            readable = "Please check your input and try again."
            raw_details = [readable]
        return Response(
            {
                "ok": False,
                "error_code": "VALIDATION_ERROR",
                "message": readable,
                "detail": readable,
                "error": readable,
                "details": raw_details,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(exc, (ProtectedError, RestrictedError)):
        msg = "This record cannot be deleted because other school records still depend on it."
        return Response(
            {
                "ok": False,
                "error_code": "RECORD_IN_USE",
                "message": msg,
                "detail": msg,
                "error": msg,
            },
            status=status.HTTP_409_CONFLICT,
        )

    if isinstance(exc, (DataError, OverflowError)):
        msg = "One or more submitted values are out of range or formatted incorrectly. Please check your input."
        return Response(
            {
                "ok": False,
                "error_code": "INVALID_INPUT",
                "message": msg,
                "detail": msg,
                "error": msg,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(exc, IntegrityError):
        view_name = context.get("view").__class__.__name__ if context.get("view") else "UnknownView"
        logger.warning("Database integrity conflict in %s: %s", view_name, exc)
        raw_text = str(exc).lower()
        if "unique" in raw_text or "duplicate" in raw_text:
            msg = "A matching record already exists. Please use a unique value and try again."
            code = "DUPLICATE_RECORD"
        elif "foreign key" in raw_text:
            msg = "A selected linked record was not found or is still in use."
            code = "INVALID_REFERENCE"
        else:
            msg = "This change could not be saved because of a database rule conflict. Please check your entries."
            code = "DATA_CONFLICT"
        return Response(
            {
                "ok": False,
                "error_code": code,
                "message": msg,
                "detail": msg,
                "error": msg,
            },
            status=status.HTTP_409_CONFLICT,
        )

    if isinstance(exc, (OperationalError, InterfaceError)):
        view_name = context.get("view").__class__.__name__ if context.get("view") else "UnknownView"
        logger.warning("Database connection error in %s: %s", view_name, exc)
        try:
            close_old_connections()
        except Exception:
            pass
        return Response(
            {
                "ok": False,
                "error_code": "DATABASE_UNAVAILABLE",
                "message": "The school database is temporarily busy or unavailable. Please try again in a moment.",
                "detail": "The school database is temporarily busy or unavailable. Please try again in a moment.",
                "error": "The school database is temporarily busy or unavailable. Please try again in a moment.",
            },
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    view_name = context.get("view").__class__.__name__ if context.get("view") else "UnknownView"
    logger.exception("Unhandled server error in %s: %s", view_name, exc)
    fallback_msg = "An unexpected server error occurred. Please try again."
    return Response(
        {
            "ok": False,
            "error_code": "INTERNAL_SERVER_ERROR",
            "message": fallback_msg,
            "detail": fallback_msg,
            "error": fallback_msg,
        },
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
