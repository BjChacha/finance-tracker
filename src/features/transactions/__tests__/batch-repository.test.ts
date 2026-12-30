jest.mock('@/db/client', () => ({
  db: {
    insert: jest.fn(),
    select: jest.fn(),
  },
  withTransaction: jest.fn(),
}));

// newId 依赖 expo-crypto（jest 环境不可用），桩为自增值便于断言。
let mockIdSeq = 0;
jest.mock('@/lib/id', () => ({
  newId: () => `gen-id-${++mockIdSeq}`,
}));

import { db, withTransaction } from '@/db/client';
import { transactions } from '@/db/schema';
import { toDateKey } from '@/lib/date';
import { createTransactions, type TxInput } from '../repository';

const mockInsert = db.insert as jest.Mock;
const mockSelect = db.select as jest.Mock;
const mockWithTransaction = withTransaction as jest.Mock;

const mockValues = jest.fn();
const mockOnConflict = jest.fn();
const mockReturning = jest.fn();
const mockLimit = jest.fn();

const DATE_A = new Date('2026-01-15T12:00:00').getTime();
const DATE_B = new Date('2026-01-16T09:30:00').getTime();

function makeInput(overrides: Partial<TxInput> = {}): TxInput {
  return {
    type: 'expense',
    amount: 1_234,
    accountId: 'acc-1',
    categoryId: 'cat-1',
    date: DATE_A,
    note: '午餐',
    tags: ['智能'],
    clientTag: 'nl-a',
    categorySource: 'nl',
    ...overrides,
  };
}

describe('createTransactions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIdSeq = 0;
    mockValues.mockReturnValue(undefined);
    mockOnConflict.mockReturnValue(undefined);
    mockInsert.mockImplementation(() => ({
      values: (value: unknown) => {
        mockValues(value);
        return {
          onConflictDoNothing: (option: unknown) => {
            mockOnConflict(option);
            return { returning: mockReturning };
          },
        };
      },
    }));
    mockSelect.mockImplementation(() => ({
      from: () => ({
        where: (condition: unknown) => ({
          limit: (limit: number) => {
            mockLimit(condition, limit);
            return mockLimit.mock.results.at(-1)?.value;
          },
        }),
      }),
    }));
    mockWithTransaction.mockImplementation(async (fn: () => Promise<unknown>) => fn());
  });

  it('empties out without opening a transaction for an empty batch', async () => {
    await expect(createTransactions([])).resolves.toEqual([]);
    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects before opening a transaction when any input is invalid', async () => {
    await expect(
      createTransactions([makeInput(), makeInput({ amount: 0, clientTag: 'nl-b' })]),
    ).rejects.toThrow('金额必须为正数');

    expect(mockWithTransaction).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('inserts all inputs in one transaction and returns ids aligned with inputs', async () => {
    mockReturning
      .mockResolvedValueOnce([{ id: 'tx-inserted-1' }])
      .mockResolvedValueOnce([{ id: 'tx-inserted-2' }]);

    const ids = await createTransactions([
      makeInput(),
      makeInput({
        type: 'income',
        amount: 5_000,
        accountId: 'acc-2',
        categoryId: 'cat-2',
        date: DATE_B,
        note: '报销',
        tags: [],
        clientTag: 'nl-b',
        categorySource: 'rule',
      }),
    ]);

    expect(ids).toEqual(['tx-inserted-1', 'tx-inserted-2']);
    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledTimes(2);
    expect(mockInsert).toHaveBeenNthCalledWith(1, transactions);
    expect(mockInsert).toHaveBeenNthCalledWith(2, transactions);

    expect(mockValues).toHaveBeenCalledTimes(2);
    expect(mockValues.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        id: 'gen-id-1',
        type: 'expense',
        amount: 1_234,
        amountBaseCents: 1_234,
        accountId: 'acc-1',
        categoryId: 'cat-1',
        date: DATE_A,
        dateKey: toDateKey(DATE_A),
        note: '午餐',
        tags: ['智能'],
        clientTag: 'nl-a',
        categorySource: 'nl',
      }),
    );
    expect(mockValues.mock.calls[1]![0]).toEqual(
      expect.objectContaining({
        id: 'gen-id-2',
        type: 'income',
        amount: 5_000,
        amountBaseCents: 5_000,
        dateKey: toDateKey(DATE_B),
        tags: [],
        clientTag: 'nl-b',
        categorySource: 'rule',
      }),
    );
    expect(mockOnConflict).toHaveBeenCalledTimes(2);
    expect(mockOnConflict).toHaveBeenNthCalledWith(1, { target: transactions.clientTag });
    expect(mockOnConflict).toHaveBeenNthCalledWith(2, { target: transactions.clientTag });
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('returns the existing id looked up by clientTag when insert conflicts', async () => {
    mockReturning
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'tx-inserted-2' }]);
    mockLimit.mockReturnValueOnce(Promise.resolve([{ id: 'tx-existing-1' }]));

    const ids = await createTransactions([
      makeInput({ clientTag: 'nl-duplicate' }),
      makeInput({ clientTag: 'nl-b', note: '打车' }),
    ]);

    expect(ids).toEqual(['tx-existing-1', 'tx-inserted-2']);
    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
    expect(mockSelect).toHaveBeenCalledTimes(1);
    expect(mockSelect).toHaveBeenCalledWith({ id: transactions.id });
    expect(mockLimit).toHaveBeenCalledWith(expect.anything(), 1);
  });

  it('propagates insert failures without running later inserts', async () => {
    mockReturning.mockRejectedValueOnce(new Error('insert failed'));

    await expect(
      createTransactions([
        makeInput({ clientTag: 'nl-a' }),
        makeInput({ clientTag: 'nl-b' }),
      ]),
    ).rejects.toThrow('insert failed');

    expect(mockWithTransaction).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});
