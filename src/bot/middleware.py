import functools
from src.config.settings import TELEGRAM_USER_ID


def authorized(func):
    """Decorator that restricts handler to authorized user only."""

    @functools.wraps(func)
    async def wrapper(update, context, *args, **kwargs):
        if update.effective_user.id != TELEGRAM_USER_ID:
            await update.message.reply_text("\u26d4 Unauthorized.")
            return
        return await func(update, context, *args, **kwargs)

    return wrapper
