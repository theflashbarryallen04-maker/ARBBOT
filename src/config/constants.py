from decimal import Decimal

# Price offsets for order placement
AGGRESSIVE_OFFSET = Decimal("0.02")   # 2% aggressive limit order offset
RETRY_OFFSET = Decimal("0.03")        # 3% retry/flatten order offset

# Order timing
ORDER_TIMEOUT = 5                      # seconds to wait for fill before cancel

# Circuit breakers
OPEN_ZERO_FILL_CIRCUIT_BREAKER = 5    # consecutive zero-fills before HALT in open mode
CLOSE_ZERO_FILL_CIRCUIT_BREAKER = 10  # consecutive zero-fills before HALT in close mode

# Flatten retry
FLATTEN_MAX_RETRIES = 2               # flatten retry attempts at same RETRY_OFFSET

# Staleness
STALE_PRICE_SECONDS = 30              # seconds before price is considered stale
ZERO_FILL_PAUSE_SECONDS = 30          # seconds to pause after zero-fill threshold

# Cancel verification
CANCEL_VERIFY_ATTEMPTS = 5            # max poll attempts to confirm cancel
CANCEL_VERIFY_DELAY = 0.5             # seconds between cancel verify polls
