import functools
import logging

from telegram import Update
from telegram.ext import ContextTypes

from src.config.settings import TELEGRAM_USER_ID

logger = logging.getLogger(__name__)


def authorized(func):
    """Decorator that restricts handler to authorized user only."""

    @functools.wraps(func)
    async def wrapper(
        update: Update, context: ContextTypes.DEFAULT_TYPE, *args, **kwargs
    ):
        if update.effective_user.id != TELEGRAM_USER_ID:
            logger.warning(
                "Unauthorized access attempt from user %s",
                update.effective_user.id,
            )
            if update.callback_query:
                await update.callback_query.answer("Unauthorized.")
            elif update.message:
                await update.message.reply_text("Unauthorized.")
            return
        return await func(update, context, *args, **kwargs)

    return wrapper
