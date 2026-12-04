import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { describe, expect, it } from 'vitest';
import { ShipFileUpload } from './ship-file-upload';

@Component({
  imports: [ShipFileUpload],
  template: `
    <sh-file-upload multiple />
    <sh-file-upload />
  `,
})
class HostComponent {}

const file = (name: string) => new File(['x'], name);

describe('ShipFileUpload', () => {
  it('enables multiple from a bare attribute and appends files', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    const [withMultiple, single] = fixture.debugElement
      .queryAll(By.directive(ShipFileUpload))
      .map((el) => el.componentInstance as ShipFileUpload);

    expect(withMultiple.multiple()).toBe(true);
    expect(single.multiple()).toBe(false);

    const inputs = fixture.nativeElement.querySelectorAll('input[type="file"]') as NodeListOf<HTMLInputElement>;
    expect(inputs[0].hasAttribute('multiple')).toBe(true);
    expect(inputs[1].hasAttribute('multiple')).toBe(false);

    withMultiple.handleFileUpload([file('a.txt')]);
    withMultiple.handleFileUpload([file('b.txt')]);
    expect(withMultiple.files().map((f) => f.name)).toEqual(['a.txt', 'b.txt']);

    single.handleFileUpload([file('a.txt')]);
    single.handleFileUpload([file('b.txt')]);
    expect(single.files().map((f) => f.name)).toEqual(['b.txt']);
  });
});
