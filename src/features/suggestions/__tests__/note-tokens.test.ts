import {
  MAX_NOTE_KEY_LENGTH,
  MAX_NOTE_TOKENS,
  MAX_TOKENS_PER_NOTE,
  amountBucketOf,
  correctionWeightKey,
  noteKeyFromNote,
  tokenizeNote,
} from '../note-tokens';

describe('tokenizeNote', () => {
  it('提取精确商户 key、空白词与 CJK 2–4 gram，并剔除数字与单字', () => {
    const tokens = tokenizeNote('瑞幸咖啡 拿铁 3 杯');
    expect(tokens).toEqual(
      expect.arrayContaining([
        '瑞幸咖啡拿铁杯',
        '瑞幸咖啡 拿铁 杯',
        '瑞幸咖啡',
        '拿铁',
        '瑞幸',
        '幸咖',
        '咖啡',
        '瑞幸咖',
        '幸咖啡',
      ]),
    );
    expect(tokens).not.toContain('杯');
    expect(tokens).not.toContain('3');
  });

  it('英文品牌归一化为小写并保留空白短语', () => {
    expect(tokenizeNote('Luckin Coffee #123!')).toEqual([
      'luckincoffee',
      'luckin coffee',
      'luckin',
      'coffee',
    ]);
  });

  it('停用词与通用交易词不作为独立 token', () => {
    const tokens = tokenizeNote('the coffee 的 今天');
    expect(tokens).toContain('coffee');
    expect(tokens).not.toContain('the');
    expect(tokens).not.toContain('今天');
    expect(tokens).not.toContain('的');
  });

  it('相同 token 只出现一次', () => {
    const tokens = tokenizeNote('咖啡 咖啡 咖啡');
    expect(tokens).toEqual([...new Set(tokens)]);
    expect(tokens.filter((token) => token === '咖啡')).toHaveLength(1);
  });

  it('空字符串、纯数字、纯标点与单个字返回空数组', () => {
    expect(tokenizeNote('')).toEqual([]);
    expect(tokenizeNote('   ')).toEqual([]);
    expect(tokenizeNote('12345 !!!')).toEqual([]);
    expect(tokenizeNote('杯')).toEqual([]);
  });

  it('超长备注按 MAX_TOKENS_PER_NOTE 截断且 token 长度不超过 20', () => {
    const longNote = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥春夏秋冬东南西北';
    const tokens = tokenizeNote(longNote);
    expect(tokens).toHaveLength(MAX_TOKENS_PER_NOTE);
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const token of tokens) {
      expect(Array.from(token).length).toBeLessThanOrEqual(MAX_NOTE_KEY_LENGTH);
    }
  });

  it('两个汉字的商户名只产出一个 token', () => {
    expect(tokenizeNote('咖啡')).toEqual(['咖啡']);
  });
});

describe('noteKeyFromNote', () => {
  it('归一化为小写、去首尾空白、去数字标点', () => {
    expect(noteKeyFromNote('  瑞幸咖啡  ')).toBe('瑞幸咖啡');
    expect(noteKeyFromNote('STARBUCKS  COFFEE')).toBe('starbucks coffee');
    expect(noteKeyFromNote('Luckin #123')).toBe('luckin');
    expect(noteKeyFromNote('咖啡123')).toBe('咖啡');
  });

  it('空、单字符、纯数字或纯标点返回 null', () => {
    expect(noteKeyFromNote('')).toBeNull();
    expect(noteKeyFromNote('   ')).toBeNull();
    expect(noteKeyFromNote('a')).toBeNull();
    expect(noteKeyFromNote('123!!!')).toBeNull();
    expect(noteKeyFromNote('的')).toBeNull();
  });

  it('超长时截断到 20 个字符（符合规则关键词上限）', () => {
    const key = noteKeyFromNote('瑞幸咖啡瑞幸咖啡瑞幸咖啡瑞幸咖啡瑞幸咖啡瑞幸咖啡');
    expect(key).not.toBeNull();
    expect(Array.from(key as string)).toHaveLength(MAX_NOTE_KEY_LENGTH);
  });
});

describe('amountBucketOf', () => {
  it('按数量级分桶（本位币分，取绝对值）', () => {
    expect(amountBucketOf(0)).toBe('0-10');
    expect(amountBucketOf(999)).toBe('0-10');
    expect(amountBucketOf(1000)).toBe('10-30');
    expect(amountBucketOf(2999)).toBe('10-30');
    expect(amountBucketOf(3000)).toBe('30-100');
    expect(amountBucketOf(9999)).toBe('30-100');
    expect(amountBucketOf(10000)).toBe('100-300');
    expect(amountBucketOf(29999)).toBe('100-300');
    expect(amountBucketOf(30000)).toBe('300-1000');
    expect(amountBucketOf(99999)).toBe('300-1000');
    expect(amountBucketOf(100000)).toBe('1000+');
    expect(amountBucketOf(-1500)).toBe('10-30');
    expect(amountBucketOf(Number.NaN)).toBe('0-10');
  });
});

describe('correctionWeightKey', () => {
  it('拼成 token|amountBucket|categoryId', () => {
    expect(correctionWeightKey('瑞幸咖啡', '10-30', 'food')).toBe('瑞幸咖啡|10-30|food');
  });
});

describe('constants', () => {
  it('倒排索引 token 上限为 600', () => {
    expect(MAX_NOTE_TOKENS).toBe(600);
  });
});
