# db/seed

Fake data for demo mode and tests (`fakeData.ts`). Never real account data. `seedFakeData()` refuses a database whose name doesn't contain `test` (unless `allowNonTestDatabase: true`) and refuses one that already has accounts or transactions.
