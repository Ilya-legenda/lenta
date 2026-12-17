import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { safeFilename, uniqueDownloadPath } from './download-path.ts';

describe('safeFilename', () => {
  it('keeps ordinary names', () => {
    assert.equal(safeFilename('report.pdf'), 'report.pdf');
    assert.equal(safeFilename('Отчёт 2026.xlsx'), 'Отчёт 2026.xlsx');
  });

  it('drops directories, so a server cannot write outside the folder', () => {
    assert.equal(safeFilename('../../etc/passwd'), 'passwd');
    assert.equal(safeFilename('C:\\Windows\\evil.exe'), 'evil.exe');
  });

  it('replaces reserved and control characters', () => {
    assert.equal(safeFilename('a<b>:c"d|e?f*.txt'), 'a_b__c_d_e_f_.txt');
    assert.equal(safeFilename('line\nbreak.txt'), 'line_break.txt');
  });

  it('never returns an empty or dot-only name', () => {
    for (const bad of ['', '   ', '.', '..', 'dir/']) assert.equal(safeFilename(bad), 'download', JSON.stringify(bad));
  });
});

describe('uniqueDownloadPath', () => {
  const dir = '/dl';
  const takenSet = (...names: string[]) => (p: string) => names.map((n) => path.join(dir, n)).includes(p);

  it('uses the name as is when free', () => {
    assert.equal(uniqueDownloadPath(dir, 'report.pdf', takenSet()), path.join(dir, 'report.pdf'));
  });

  it('numbers before the extension when taken', () => {
    assert.equal(uniqueDownloadPath(dir, 'report.pdf', takenSet('report.pdf')), path.join(dir, 'report (1).pdf'));
    assert.equal(uniqueDownloadPath(dir, 'report.pdf', takenSet('report.pdf', 'report (1).pdf')), path.join(dir, 'report (2).pdf'));
  });

  it('handles names without an extension and dotfiles', () => {
    assert.equal(uniqueDownloadPath(dir, 'README', takenSet('README')), path.join(dir, 'README (1)'));
    assert.equal(uniqueDownloadPath(dir, '.bashrc', takenSet('.bashrc')), path.join(dir, '.bashrc (1)'));
  });

  it('sanitizes before choosing', () => {
    assert.equal(uniqueDownloadPath(dir, '../secret.txt', takenSet()), path.join(dir, 'secret.txt'));
  });
});
