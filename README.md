# EVE Structure Pulse Engine

Separate Netlify scanner for CHoCH, BOS and structure bias.

This version calls Twelve Data directly and saves its own candle cache to the same Supabase project. It is designed to run beside EVE Bias and EVE Zones.

## What it scans

Same 12 EVE markets:

- XAU/USD
- XAG/USD
- EUR/USD
- GBP/USD
- USD/JPY
- AUD/USD
- USD/CAD
- EUR/JPY
- GBP/JPY
- BTC/USD
- ETH/USD
- SOL/USD

## Timeframes

- H1 = guardrail structure
- M15 = main CHoCH/BOS structure
- M5 = active structure
- M1 = not used

## CHoCH / BOS rules

- Uses confirmed swing highs and swing lows.
- Breaks must be candle closes beyond swing levels.
- Wick-only breaks are not confirmed.
- CHoCH is a break against the prior active structure bias.
- BOS is continuation in the active structure bias.
- M15 is the main structure read.

## Alarms

Each asset has:

- Custom price alarm
- CHoCH alarm
- BOS alarm
- Bias flip alarm

Sound alarms require the dashboard to be open and `Enable Alarm Sound` pressed.

## Netlify variables

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
TWELVEDATA_API_KEY
EVE_ADMIN_PASSWORD
```

## Schedule

Runs every 5 minutes, one minute after EVE Bias:

```text
01, 06, 11, 16, 21, 26, 31, 36, 41, 46, 51, 56
```

Cron in `netlify/functions/eve-structure-scan.js`:

```text
1-59/5 * * * *
```

At the weekend it will only scan crypto, because forex/metals are closed.
