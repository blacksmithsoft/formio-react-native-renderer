// Copyright 2026 BlackSmithSoft B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { FormioRenderer } from '../../src/form/FormioRenderer';
import { parseForm } from '../../src/engine/parseForm';
import { focusCalls, scrollCalls } from '../support/render';
import { mount, type Mounted } from './support';

/**
 * The keyboard's return key: Next while another text input follows, Done on the last — and Next
 * actually goes there. See `src/form/keyboardChain.ts`.
 */

const text = (key: string, extra: Record<string, unknown> = {}) => ({
  type: 'textfield',
  key,
  label: key,
  placeholder: key,
  input: true,
  ...extra,
});

/** The return key of every input, in drawn order, named by placeholder. */
const keys = (view: Mounted): [unknown, unknown][] =>
  view.inputs().map((input) => [input.props.placeholder, input.props.returnKeyType]);

const submit = (view: Mounted, placeholder: string): void => {
  const input = view.inputs().find((node) => node.props.placeholder === placeholder);
  if (!input) throw new Error(`no input ${placeholder}`);
  focusCalls.length = 0;
  act(() => input.props.onSubmitEditing());
};

describe('the return key', () => {
  it('reads Next on every field but the last, which reads Done', () => {
    const view = mount({ components: [text('a'), text('b'), text('c')] });
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['b', 'next'],
      ['c', 'done'],
    ]);
  });

  it('reads Done on a form with a single field', () => {
    expect(keys(mount({ components: [text('only')] }))).toEqual([['only', 'done']]);
  });

  it('keeps the keyboard up on Next and lets it go on Done', () => {
    const view = mount({ components: [text('a'), text('b')] });
    expect(view.inputs().map((input) => input.props.submitBehavior)).toEqual(['submit', 'blurAndSubmit']);
  });

  it('is set on number pads too, which have no return key of their own on iOS', () => {
    const view = mount({
      components: [
        { type: 'number', key: 'qty', label: 'Qty', placeholder: 'qty', input: true },
        { type: 'phoneNumber', key: 'tel', label: 'Tel', placeholder: 'tel', input: true },
      ],
    });
    expect(keys(view)).toEqual([
      ['qty', 'next'],
      ['tel', 'done'],
    ]);
  });

  it('leaves a textarea its own return key, for new lines', () => {
    const view = mount({
      components: [text('a'), { type: 'textarea', key: 'notes', label: 'Notes', placeholder: 'notes', input: true }, text('c')],
    });
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['notes', undefined],
      ['c', 'done'],
    ]);
    expect(view.inputs()[1]?.props.onSubmitEditing).toBeUndefined();
  });
});

describe('pressing Next', () => {
  it('moves the focus to the following field', () => {
    const view = mount({ components: [text('a'), text('b'), text('c')] });
    submit(view, 'a');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'b' }]);
    submit(view, 'b');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'c' }]);
  });

  it('dismisses the keyboard from the last field instead', () => {
    const view = mount({ components: [text('a'), text('b')] });
    submit(view, 'b');
    expect(focusCalls).toEqual([{ action: 'blur', placeholder: 'b' }]);
  });

  it('can land on a textarea', () => {
    const view = mount({
      components: [text('a'), { type: 'textarea', key: 'notes', label: 'Notes', placeholder: 'notes', input: true }],
    });
    expect(keys(view)[0]).toEqual(['a', 'next']);
    submit(view, 'a');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'notes' }]);
  });

  it('steps over controls the keyboard cannot type into', () => {
    const view = mount({
      components: [
        text('a'),
        { type: 'checkbox', key: 'agree', label: 'Agree', input: true },
        { type: 'select', key: 'colour', label: 'Colour', input: true, data: { values: [{ label: 'Red', value: 'red' }] } },
        text('b'),
      ],
    });
    submit(view, 'a');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'b' }]);
  });

  it('steps over a disabled field, and does not count it as a next field', () => {
    const view = mount({ components: [text('a'), text('b', { disabled: true }), text('c'), text('d', { disabled: true })] });
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['b', undefined],
      ['c', 'done'],
      ['d', undefined],
    ]);
    submit(view, 'a');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'c' }]);
  });

  it('offers nothing on a read-only form', () => {
    const view = mount({ components: [text('a'), text('b')] }, { readOnly: true });
    expect(keys(view)).toEqual([
      ['a', undefined],
      ['b', undefined],
    ]);
  });

  it('scrolls the field it lands on into view', () => {
    const schema = { components: [text('a'), text('b')] };
    const view = mount(schema, { element: (ref) => <FormioRenderer ref={ref} schema={schema} scrollable /> });
    submit(view, 'a');
    expect(scrollCalls).toHaveLength(1);
    expect(scrollCalls[0]?.animated).toBe(true);
  });
});

describe('a form that changes shape', () => {
  it('follows document order when a conditional reveals a field mid-form', () => {
    const view = mount({
      components: [text('a'), text('b', { conditional: { show: true, when: 'a', eq: 'yes' } }), text('c')],
    });
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['c', 'done'],
    ]);

    view.type(0, 'yes');
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['b', 'next'],
      ['c', 'done'],
    ]);
    // `b` mounted last, but it is drawn second — and that is where Next goes.
    submit(view, 'a');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'b' }]);
    submit(view, 'b');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'c' }]);
  });

  it('turns the last field into Next when a field appears after it, and back again', () => {
    const view = mount({
      components: [text('a'), text('b', { conditional: { show: true, when: 'a', eq: 'yes' } })],
    });
    expect(keys(view)).toEqual([['a', 'done']]);
    view.type(0, 'yes');
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['b', 'done'],
    ]);
    view.type(0, 'no');
    expect(keys(view)).toEqual([['a', 'done']]);
  });

  it('threads a new grid row in ahead of the fields below the grid', () => {
    const view = mount({
      components: [
        { type: 'datagrid', key: 'lines', label: 'Lines', input: true, components: [text('item'), text('qty')] },
        text('after'),
      ],
    });
    view.press('Add Another');
    const drawn = keys(view);
    expect(drawn.map(([, key]) => key)).toEqual([...drawn.slice(0, -1).map(() => 'next'), 'done']);
    expect(drawn[drawn.length - 1]?.[0]).toBe('after');

    // The last cell of the new row hands over to the field under the grid.
    const lastCell = view.inputs()[drawn.length - 2]!;
    focusCalls.length = 0;
    act(() => lastCell.props.onSubmitEditing());
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'after' }]);
  });

  it('ends the chain at the end of the page being drawn', () => {
    // The wizard draws one page of a larger form; the next page's fields are not on screen.
    const schema = { components: [text('a'), text('b'), text('c')] };
    const page = parseForm(schema).components.slice(0, 2);
    const view = mount(schema, {
      element: (ref) => <FormioRenderer ref={ref} schema={schema} components={page} />,
    });
    expect(keys(view)).toEqual([
      ['a', 'next'],
      ['b', 'done'],
    ]);
  });
});

describe('controls with more than one box', () => {
  it('walks the boxes of a day field before leaving it', () => {
    const view = mount({ components: [{ type: 'day', key: 'dob', label: 'Born', input: true }, text('after')] });
    expect(keys(view)).toEqual([
      ['Month', 'next'],
      ['Day', 'next'],
      ['Year', 'next'],
      ['after', 'done'],
    ]);
    submit(view, 'Month');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'Day' }]);
    submit(view, 'Year');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'after' }]);
  });

  it('adds a tag on return and only moves on from an empty box', () => {
    const view = mount({
      components: [{ type: 'tags', key: 'tags', label: 'Tags', placeholder: 'tag', input: true }, text('after')],
    });
    const box = () => view.inputs()[0]!;
    // Adding a tag must never drop the keyboard.
    expect(box().props.submitBehavior).toBe('submit');

    act(() => box().props.onChangeText('red'));
    submit(view, 'tag');
    expect(view.handle().getData()).toEqual({ tags: ['red'] });
    expect(focusCalls).toEqual([]);

    submit(view, 'tag');
    expect(focusCalls).toEqual([{ action: 'focus', placeholder: 'after' }]);
  });
});
