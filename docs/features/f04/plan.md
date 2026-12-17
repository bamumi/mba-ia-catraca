1. Add ticket schema and occupied lookup for F03.
2. Implement one purchase path shared by web/API, with lock + pricing snapshot and durable gateway schedule.
3. Implement My Tickets and SDK-neutral background runner; test simulated time, declines, expiration after restart and multi-client contention.
4. Ask a separate evaluator to reproduce individual and cross-feature gates.
