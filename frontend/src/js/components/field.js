import { el } from '../utils/dom.js';

export function createTextInput({
  id,
  type = 'text',
  value = '',
  placeholder = '',
  maxLength,
  autocomplete = 'off',
  inputMode,
  name,
}) {
  return el('input', {
    id,
    name,
    type,
    className: 'input',
    value: value ?? '',
    placeholder: placeholder || undefined,
    maxlength: maxLength || undefined,
    autocomplete,
    inputmode: inputMode || undefined,
  });
}

export function createField({ id, label, hint, control, className = '' }) {
  const wrapper = el('div', { className: `field ${className}`.trim() });
  if (label) {
    wrapper.appendChild(el('label', { className: 'field__label', htmlFor: id, text: label }));
  }
  wrapper.appendChild(control);
  const describedBy = [];
  if (hint) {
    const hintId = `${id}-hint`;
    const hintNode = el('p', { className: 'field__hint', id: hintId, text: hint });
    wrapper.appendChild(hintNode);
    describedBy.push(hintId);
  }
  const errorNode = el('p', { className: 'field__error', id: `${id}-error`, hidden: true });
  wrapper.appendChild(errorNode);
  describedBy.push(`${id}-error`);
  if (control && typeof control.setAttribute === 'function') {
    control.setAttribute('aria-describedby', describedBy.join(' '));
    control.setAttribute('aria-invalid', 'false');
  }
  return {
    wrapper,
    control,
    errorNode,
    setError(message) {
      if (!message) {
        this.clearError();
        return;
      }
      errorNode.textContent = message;
      errorNode.hidden = false;
      if (control) {
        control.setAttribute('aria-invalid', 'true');
      }
      wrapper.classList.add('has-error');
    },
    clearError() {
      errorNode.textContent = '';
      errorNode.hidden = true;
      if (control) {
        control.setAttribute('aria-invalid', 'false');
      }
      wrapper.classList.remove('has-error');
    },
  };
}

export function createSwitchField({
  id,
  label,
  description = '',
  checked = false,
  onChange,
  disabled = false,
}) {
  const input = el('input', {
    type: 'checkbox',
    id,
    className: 'switch__input',
    checked: Boolean(checked),
    disabled: Boolean(disabled),
  });
  if (typeof onChange === 'function') {
    input.addEventListener('change', () => onChange(input.checked));
  }
  const hintNode = el('p', {
    className: 'field__hint',
    text: description || '',
    hidden: !description,
  });
  const wrapper = el('div', { className: 'field field--switch' }, [
    el('div', { className: 'field__text' }, [
      el('label', { className: 'field__label', htmlFor: id, text: label }),
      hintNode,
    ]),
    el('label', { className: 'switch' }, [
      input,
      el('span', { className: 'switch__track', 'aria-hidden': 'true' }),
    ]),
  ]);
  return {
    wrapper,
    input,
    setChecked(value) {
      input.checked = Boolean(value);
    },
    setDisabled(value) {
      input.disabled = Boolean(value);
    },
    setDescription(text) {
      hintNode.textContent = text || '';
      hintNode.hidden = !text;
    },
  };
}

export function createRadioGroup({ name, legend, options, value, onChange, disabled = false }) {
  const fieldset = el('fieldset', { className: 'radio-group' });
  fieldset.appendChild(el('legend', { className: 'field__label', text: legend }));
  const inputs = new Map();
  for (const option of options) {
    const id = `${name}-${option.value}`;
    const input = el('input', {
      type: 'radio',
      name,
      id,
      value: option.value,
      checked: option.value === value,
      disabled: Boolean(disabled),
    });
    input.addEventListener('change', () => {
      if (input.checked && typeof onChange === 'function') {
        onChange(option.value);
      }
    });
    inputs.set(option.value, input);
    fieldset.appendChild(el('label', { className: 'radio-option', htmlFor: id }, [
      input,
      el('span', { className: 'radio-option__body' }, [
        el('span', { className: 'radio-option__label', text: option.label }),
        option.description
          ? el('span', { className: 'radio-option__description', text: option.description })
          : null,
      ]),
    ]));
  }
  return {
    element: fieldset,
    setValue(nextValue) {
      for (const [optionValue, input] of inputs.entries()) {
        input.checked = optionValue === nextValue;
      }
    },
    setDisabled(nextDisabled) {
      for (const input of inputs.values()) {
        input.disabled = Boolean(nextDisabled);
      }
    },
  };
}
