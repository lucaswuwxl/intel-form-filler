// ===== AI Form Filler Content Script =====
(() => {
  'use strict';

  const CONTENT_INSTANCE_KEY = '__AI_FORM_FILLER_CONTENT_LOADED__';
  if (window[CONTENT_INSTANCE_KEY]) return;
  window[CONTENT_INSTANCE_KEY] = true;

  let currentBtn = null;
  let activeForm = null;
  let hideTimer = null;
  var attachedContainers = new WeakSet();
  let isEnabled = true;
  let dailyCount = 0;
  let previewMode = true;
  let licenseActive = false;
  let aiTotalUsage = 0;
  let lastRightClickedField = null;
  let fillLoadingOverlay = null;
  let activePreviewCleanup = null;
  const FREE_AI_TOTAL_LIMIT = 10;
  const CUSTOM_PROFILE_FIELD_LIMIT = 100;
  const DEFAULT_PROFILE_KEYS = ['name', 'email', 'phone', 'company', 'position', 'address', 'website', 'wechat'];
  const FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([type="file"]), textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]';
  // Generic DOM hints for survey/quiz engines. These are semantic markers
  // (question-ish containers and title-ish elements), not per-site selectors.
  const SURVEY_NODE_SELECTOR = '.question, .survey-item, .survey-question, .que, .quiz-question, .exam-question, .qz-question, fieldset, [class*="question"], [class*="survey-item"], [class*="quiz-question"], [class*="exam-question"]';
  const SURVEY_TITLE_SELECTOR = '.question-title, .question__title, .question-head, .survey-question__title, legend, [role="heading"], [class*="question-title"], [class*="question-head"]';
  const LONG_TITLE_LIMIT = 36;

  function loadSettings() {
    chrome.storage.sync.get(
      ['enabled', 'totalCount', 'previewMode', 'licenseActive', 'aiTotalUsage'],
      (data) => {
        isEnabled = data.enabled !== false;
        previewMode = data.previewMode !== false;
        dailyCount = data.totalCount || 0;
        licenseActive = data.licenseActive === true;
        aiTotalUsage = data.aiTotalUsage || 0;
      }
    );
  }
  loadSettings();

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) isEnabled = changes.enabled.newValue !== false;
    
    
    if (changes.previewMode) previewMode = changes.previewMode.newValue !== false;
    if (changes.licenseActive) licenseActive = changes.licenseActive.newValue === true;
    if (changes.aiTotalUsage) aiTotalUsage = changes.aiTotalUsage.newValue || 0;
  });

  function getAiTotalCount() {
    return aiTotalUsage || 0;
  }

  function fieldTextHint(el, label) {
    var parts = [
      el.type || '',
      el.name || '',
      el.id || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('autocomplete') || '',
      label || '',
    ];
    if (el.labels && el.labels.length) {
      Array.prototype.forEach.call(el.labels, function(l) { parts.push(l.textContent || ''); });
    }
    var nearestLabel = el.closest && el.closest('label');
    if (nearestLabel) parts.push(nearestLabel.textContent || '');
    return parts.join(' ').toLowerCase();
  }

  function isSensitiveField(el, label) {
    if (!el) return false;
    var hint = fieldTextHint(el, label);
    if (/(^|\s)(one-time-code|cc-number|cc-csc|cc-exp|cc-name)(\s|$)/.test(hint)) return true;
    return /验证码|校验码|动态码|信用卡|银行卡|支付密码|交易密码|otp|2fa|mfa|verification code|security code|cvv|cvc|credit card|card number|(^|[\s_-])pin([\s_-]|$)/.test(hint);
  }

  function fieldDescriptorHint(field) {
    if (!field) return '';
    return [
      field.type || '',
      field.name || '',
      field.id || '',
      field.placeholder || '',
      field.label || '',
      field.questionText || '',
    ].join(' ').toLowerCase();
  }

  function isPasswordFieldDescriptor(field) {
    var hint = fieldDescriptorHint(field);
    return !!field && (String(field.type || '').toLowerCase() === 'password' || /密码|口令|password|pwd/.test(hint));
  }

  function isPasswordProfileKey(key) {
    return /密码|口令|password|pwd/.test(String(key || '').toLowerCase());
  }

  function normalizeProfileKey(key) {
    return String(key || '').toLowerCase().replace(/[\s:：*（）()\-_/\\]+/g, '');
  }

  function isSensitiveProfileKey(key) {
    var raw = String(key || '').toLowerCase();
    var norm = normalizeProfileKey(key);
    if (isPasswordProfileKey(key)) return true;
    if (/令牌|密钥|私钥|许可证|激活码|管理员/.test(raw)) return true;
    return /token|secret|apikey|authorization|bearer|license|licence|privatekey|accesskey|admintoken|adminkey/.test(norm);
  }

  function getProfilePasswordValues(profile) {
    return Object.keys(profile || {}).filter(isPasswordProfileKey).map(function(k) {
      var v = profile[k];
      return v === undefined || v === null ? '' : String(v);
    }).filter(function(v) { return v.length > 0; });
  }

  function redactProfileForLog(profile) {
    var copy = {};
    Object.keys(profile || {}).forEach(function(k) {
      copy[k] = isSensitiveProfileKey(k) ? '********' : profile[k];
    });
    return copy;
  }

  function profileWithoutSensitiveValues(profile) {
    var out = {};
    var customCount = 0;
    Object.keys(profile || {}).forEach(function(k) {
      if (isSensitiveProfileKey(k)) return;
      var isDefault = DEFAULT_PROFILE_KEYS.indexOf(k) !== -1;
      if (!isDefault && customCount >= CUSTOM_PROFILE_FIELD_LIMIT) return;
      out[k] = profile[k];
      if (!isDefault) customCount++;
    });
    return out;
  }

  function isDefaultProfileKey(key) {
    return DEFAULT_PROFILE_KEYS.indexOf(key) !== -1;
  }

  function getCustomProfileFieldCount(profile) {
    return Object.keys(profile || {}).filter(function(k) { return !isDefaultProfileKey(k); }).length;
  }

  function canAddProfileKey(profile, key) {
    if (Object.prototype.hasOwnProperty.call(profile || {}, key)) return true;
    if (isDefaultProfileKey(key)) return true;
    return getCustomProfileFieldCount(profile) < CUSTOM_PROFILE_FIELD_LIMIT;
  }

  function getPasswordValueForField(field, profile) {
    var entries = Object.keys(profile || {}).filter(isPasswordProfileKey).map(function(k) {
      return { key: k, normKey: normalizeFieldKey(k), value: profile[k] };
    }).filter(function(e) {
      return e.value !== undefined && e.value !== null && String(e.value).length > 0;
    });
    if (!entries.length) return '';
    var fieldHint = normalizeFieldKey(fieldDescriptorHint(field));
    var matched = entries.find(function(e) {
      return e.normKey && fieldHint && (fieldHint.indexOf(e.normKey) !== -1 || e.normKey.indexOf(fieldHint) !== -1);
    });
    return String((matched || entries[0]).value);
  }

  function filterPasswordResults(fields, result, profile) {
    var passwordValues = getProfilePasswordValues(profile);
    Object.keys(result || {}).forEach(function(k) {
      var field = findFieldByKey(fields, k);
      if (!isPasswordFieldDescriptor(field)) return;
      var value = result[k];
      var valueStr = value === undefined || value === null ? '' : String(value);
      if (!passwordValues.some(function(pv) { return pv === valueStr; })) {
        delete result[k];
      }
    });
    return result;
  }

  function mergePasswordProfileResults(fields, result, profile) {
    fields.forEach(function(field, i) {
      if (!isPasswordFieldDescriptor(field)) return;
      var value = getPasswordValueForField(field, profile);
      if (value) result[String(i)] = value;
    });
    return result;
  }

  function getSensitiveProfileValues(profile) {
    return Object.keys(profile || {}).filter(isSensitiveProfileKey).map(function(k) {
      var v = profile[k];
      return v === undefined || v === null ? '' : String(v);
    }).filter(function(v) { return v.length > 0; });
  }

  function isSensitiveFieldDescriptor(field) {
    if (!field) return false;
    var hint = fieldDescriptorHint(field);
    var raw = String(hint || '').toLowerCase();
    if (/令牌|密钥|私钥|许可证|激活码|管理员/.test(raw)) return true;
    var norm = normalizeFieldKey(hint);
    return /token|secret|apikey|authorization|bearer|license|licence|privatekey|accesskey|admintoken|adminkey/.test(norm);
  }

  function getSensitiveValueForField(field, profile) {
    var entries = Object.keys(profile || {}).filter(isSensitiveProfileKey).map(function(k) {
      return { key: k, normKey: normalizeFieldKey(k), value: profile[k] };
    }).filter(function(e) {
      return e.value !== undefined && e.value !== null && String(e.value).length > 0;
    });
    if (!entries.length) return '';
    var fieldHint = normalizeFieldKey(fieldDescriptorHint(field));
    if (!fieldHint) return '';
    var matched = entries.find(function(e) {
      return e.normKey && (fieldHint.indexOf(e.normKey) !== -1 || e.normKey.indexOf(fieldHint) !== -1);
    });
    return matched ? String(matched.value) : '';
  }

  function filterSensitiveResults(fields, result, profile) {
    var sensitiveValues = getSensitiveProfileValues(profile);
    Object.keys(result || {}).forEach(function(k) {
      var field = findFieldByKey(fields, k);
      if (!isSensitiveFieldDescriptor(field)) return;
      var value = result[k];
      var valueStr = value === undefined || value === null ? '' : String(value);
      if (!sensitiveValues.some(function(sv) { return sv === valueStr; })) {
        delete result[k];
      }
    });
    return result;
  }

  function mergeSensitiveProfileResults(fields, result, profile) {
    fields.forEach(function(field, i) {
      if (!isSensitiveFieldDescriptor(field)) return;
      var value = getSensitiveValueForField(field, profile);
      if (value) result[String(i)] = value;
    });
    return result;
  }

  function isVisibleControl(el) {
    if (!el || el.disabled || el.readOnly || isSensitiveField(el)) return false;
    const rect = el.getBoundingClientRect();
    var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return el.isContentEditable || el.type === 'radio' || el.type === 'checkbox' || (rect.width >= 20 && rect.height >= 10);
  }

  function getVisibleControls(container) {
    return Array.from(container.querySelectorAll(FIELD_SELECTOR)).filter(isVisibleControl);
  }

  function extractFields(form) {
    const fields = [];
    const inputs = getVisibleControls(form);
    inputs.forEach((el, idx) => {
      const isEditable = el.isContentEditable;
      const label = findLabel(el, form);
      const labelSummary = summarizeLongTitle(label);
      const choiceGroup = (el.type === 'radio' || el.type === 'checkbox') ? getChoiceGroupControls(el, form) : [];
      const choiceGroupKey = choiceGroup.length > 1 ? getChoiceGroupKey(choiceGroup, el.type) : '';
      if (isSensitiveField(el, label)) return;
      fields.push({
        index: idx,
        choiceGroupKey: choiceGroupKey,
        tag: el.tagName.toLowerCase(),
        type: isEditable ? 'contenteditable' : (el.type || ''),
        name: el.name || el.id || el.getAttribute('data-name') || '',
        id: el.id || '',
        placeholder: el.placeholder || '',
        label: label,
        labelSummary: labelSummary && labelSummary !== label ? labelSummary : '',
        radioOptions: el.type === 'radio' ? getRadioOptions(el, form) : '',
        checkboxOptions: el.type === 'checkbox' ? getCheckboxOptions(el, form) : '',
        required: el.required || false,
        options: el.tagName === 'SELECT'
          ? Array.from(el.options).map(o => o.text).join(', ')
          : '',
        selectOptions: el.tagName === 'SELECT'
          ? Array.from(el.options).map(o => normalizeLabelText(o.text) + ':' + o.value).join(', ')
          : '',
      });
    });
    // Deduplicate radio/checkbox groups
  var seen = {};
  var deduped = [];
  fields.forEach(function(f) {
    if (f.type === 'radio' || f.type === 'checkbox') {
      var key = f.choiceGroupKey || (f.type + '_' + (f.name || normalizeFieldKey(f.label)));
      if (seen[key]) return;
      seen[key] = true;
    }
    deduped.push(f);
  });
  return deduped;
  }

  function getRadioOptions(el, form) {
    var radios = getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'radio'; });
    var options = [];
    radios.forEach(function(r) {
      var label = controlLabel(r) || r.value;
      options.push(label + ':' + r.value);
    });
    return options.join(', ');
  }

  function getCheckboxOptions(el, form) {
    var checks = getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'checkbox'; });
    var options = [];
    checks.forEach(function(c) {
      var label = controlLabel(c) || c.value;
      options.push(label + ':' + c.value);
    });
    return options.join(', ');
  }
function triggerGlow(form) {
    var inputs = getVisibleControls(form);
    inputs.forEach(function(el, i) {
      setTimeout(function() {
        el.classList.add('aff-glow');
        el.addEventListener('animationend', function() { el.classList.remove('aff-glow'); }, { once: true });
      }, i * 40);
    });
  }

  function normalizeLabelText(text) {
    return String(text || '')
      .replace(/[ⓘ]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s*＊]+/, '')
      .replace(/[\s*＊]+$/, '')
      .trim();
  }

  function compactLeadSentence(text) {
    return normalizeLabelText(text)
      .replace(/^[你您]的?/, '')
      .replace(/是什么[？?]?$/, '')
      .replace(/有哪些[？?]?$/, '')
      .replace(/请(详细)?(描述|说明|列出|填写|选择)/g, '')
      .trim();
  }

  function summarizeLongTitle(text) {
    var clean = normalizeLabelText(text);
    if (!clean || clean.length <= LONG_TITLE_LIMIT) return clean;
    var withoutExamples = clean
      .replace(/（[^）]{0,80}(例如|比如|如|示例)[^）]*）/g, '')
      .replace(/\([^)]{0,80}(e\.g\.|example|for example)[^)]*\)/ig, '')
      .replace(/例如[:：].*$/i, '')
      .replace(/比如[:：].*$/i, '');
    withoutExamples = normalizeLabelText(withoutExamples);
    if (withoutExamples && withoutExamples.length <= LONG_TITLE_LIMIT) return withoutExamples;

    var sentences = (withoutExamples || clean).match(/[^。！？?；;]+[。！？?；;]?/g) || [];
    if (sentences.length > 1) {
      var summary = compactLeadSentence(sentences[0]);
      var rest = sentences.slice(1).join(' ');
      var hints = [];
      if (/项目|案例|经历|作品/.test(rest)) hints.push('项目经历');
      if (/多久|多长时间|持续|时间/.test(rest)) hints.push('持续时间');
      if (/原因|为什么|理由/.test(rest)) hints.push('原因');
      if (/要求|期望|接受/.test(rest)) hints.push('要求');
      if (/补充|其他|了解/.test(rest)) hints.push('补充信息');
      if (hints.length) summary += '、' + hints.join('、');
      summary = normalizeLabelText(summary);
      if (summary && summary.length <= LONG_TITLE_LIMIT) return summary;
      if (summary && summary.length <= LONG_TITLE_LIMIT + 8) return summary.slice(0, LONG_TITLE_LIMIT - 3) + '...';
    }

    var firstClause = (withoutExamples || clean).split(/[，,、]/)[0];
    firstClause = compactLeadSentence(firstClause);
    if (firstClause && firstClause.length >= 6 && firstClause.length <= LONG_TITLE_LIMIT) return firstClause;
    return clean.slice(0, LONG_TITLE_LIMIT - 3).trim() + '...';
  }

  function looksLikeFieldWrapper(node) {
    if (!node || !node.querySelectorAll) return false;
    var cls = ((node.className || '') + ' ' + (node.id || '')).toString().toLowerCase();
    if (/(inputs|inputouter|inputmain|wrapper|inner|suffix|prefix|choice|option|radio|checkbox)/.test(cls)) return false;
    return /(formfield|form-field|field[-_\s]|j-field|fieldmodule|form-item|form_item|fielditem)/.test(cls);
  }

  function findFieldWrapper(el, form) {
    var parent = el ? el.parentElement : null;
    while (parent && parent !== form && parent !== document.body && parent !== document.documentElement) {
      if (looksLikeFieldWrapper(parent) && parent.querySelectorAll(FIELD_SELECTOR).length >= 1) return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function nodeTextWithoutControls(node) {
    if (!node) return '';
    if (typeof node.cloneNode !== 'function') return normalizeLabelText(node.textContent || node.innerText || '');
    var clone = node.cloneNode(true);
    clone.querySelectorAll('input, textarea, select, button, svg, [contenteditable="true"], [contenteditable="plaintext-only"]').forEach(function(child) {
      child.remove();
    });
    return normalizeLabelText(clone.textContent || '');
  }

  function findFieldWrapperLabel(el, form) {
    var wrapper = findFieldWrapper(el, form);
    if (!wrapper) return '';
    var controlsChild = null;
    var children = Array.from(wrapper.children || []);
    for (var i = 0; i < children.length; i++) {
      if (children[i] === el || children[i].contains(el)) {
        controlsChild = children[i];
        break;
      }
    }
    var candidates = children.filter(function(child) {
      if (controlsChild && child === controlsChild) return false;
      if (child === el || child.contains(el)) return false;
      if (child.querySelectorAll && child.querySelectorAll(FIELD_SELECTOR).length) return false;
      var cls = ((child.className || '') + ' ' + (child.id || '')).toString().toLowerCase();
      if (/(error|help|note|tip|hint|description|suffix|prefix|button|action|icon)/.test(cls)) return false;
      return /(label|title|question|subject|caption|name)/.test(cls) || child.matches('label, legend, h1, h2, h3, h4, h5, h6');
    });
    for (var j = 0; j < candidates.length; j++) {
      var text = nodeTextWithoutControls(candidates[j]);
      if (text && text.length <= 300) return text;
    }
    for (var k = 0; k < children.length; k++) {
      var child = children[k];
      if (controlsChild && child === controlsChild) break;
      if (child === el || child.contains(el)) break;
      if (child.querySelectorAll && child.querySelectorAll(FIELD_SELECTOR).length) continue;
      var fallback = nodeTextWithoutControls(child);
      if (fallback && fallback.length <= 300) return fallback;
    }
    return '';
  }

  function precedingFieldText(parent, el) {
    if (!parent || parent === el) return '';
    var children = parent.children;
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child === el || child.contains(el)) break;
      if (child.querySelector('input, textarea, select')) continue;
      if (!/^(LABEL|SPAN|DIV|P|H[1-6]|DT|DD|TD|TH|STRONG|EM)$/i.test(child.tagName)) continue;
      var cls = (child.className || '').toString().toLowerCase();
      if (/(prefix|icon|append|suffix|btn|button|error|tip|placeholder)/.test(cls)) continue;
      var text = normalizeLabelText(child.textContent || '');
      if (text && text.length <= 300) return text;
      if (text && text.length > 40 && text.length <= 180) return text;
      if (text && text.length > 180 && text.length <= 300) return text;
      if (!text || text.length > 40 || /[，。；：！？、]/.test(text)) continue;
      return text;
    }
    return '';
  }

  function findLabel(el, form) {
    // For radio/checkbox groups, find the group label
    if (el.type === 'radio' || el.type === 'checkbox') {
      // Look for a parent .field or similar container with a label
      var container = el.closest('.field, .form-group, fieldset');
      if (container) {
        var groupLabel = container.querySelector(':scope > label:not([for]), :scope > .label, legend');
        if (groupLabel) return groupLabel.textContent.trim();
      }
    }
    var wrapperLabel = findFieldWrapperLabel(el, form);
    if (wrapperLabel) return wrapperLabel;
    if (el.id) {
      var label = form.querySelector('label[for="' + CSS.escape(el.id) + '"]')
      if (label) return label.textContent.trim();
    }
    var parent = el.parentElement;
    while (parent && parent !== form) {
      if (parent.tagName === 'LABEL') return parent.textContent.replace(el.value || '', '').trim();
      parent = parent.parentElement;
    }
    var prev = el.previousElementSibling;
    if (prev && prev.tagName === 'LABEL') return prev.textContent.trim();
    var labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      var refs = labelledby.split(/\s+/).map(function(id) {
        return document.querySelector('#' + CSS.escape(id));
      }).filter(Boolean);
      if (refs.length) {
        var joined = refs.map(function(n) { return (n.textContent || '').trim(); }).filter(Boolean).join(' ');
        if (joined) return joined;
      }
    }
    var aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    var parent = el.parentElement;
    while (parent && parent !== form) {
      var wrapperLabel = precedingFieldText(parent, el);
      if (wrapperLabel) return wrapperLabel;
      parent = parent.parentElement;
    }
    return '';
  }

  function cleanQuestionText(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .replace(/^\d+\s*\*?\s*必填\s*/i, '')
      .replace(/^\s*\d+\s*[.、．:：]\s*/, '')
      .replace(/^[\s。，、：！？]+/, '')
      .trim().slice(0, 300);
  }

  function findQuestionTitle(container, control) {
    var titleEl = container.querySelector('.question-title, .survey-question__title, .question__title, legend, [role="heading"], [class*="question-title"]');
    if (titleEl) {
      var titleText = titleEl.textContent || '';
      var seqEl = titleEl.querySelector('.question-seq, .seq, .survey-question__seq');
      var reqEl = titleEl.querySelector('.question-required, .required, .survey-question__required');
      if (seqEl) titleText = titleText.replace(seqEl.textContent || '', '');
      if (reqEl) titleText = titleText.replace(reqEl.textContent || '', '');
      var cleaned = cleanQuestionText(titleText);
      if (cleaned) return cleaned;
    }
    var children = Array.from(container.children || []);
    var parts = [];
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child === control || child.contains(control)) break;
      if (child.querySelectorAll(FIELD_SELECTOR).length) break;
      var cls = ((child.className || '') + ' ' + (child.id || '')).toLowerCase();
      if (/(option|choice|answer-item|radio|checkbox|select|input)/.test(cls)) continue;
      var text = cleanQuestionText(child.textContent);
      if (text) parts.push(text);
      if (parts.length >= 2) break;
    }
    if (parts.length) return parts.join(' ').trim();
    var legend = container.querySelector(':scope > legend');
    if (legend) return cleanQuestionText(legend.textContent);
    return '';
  }

  function findQuestionInfo(control, form) {
    var el = control.parentElement;
    var depth = 0;
    while (el && el !== form && el !== document.body && el !== document.documentElement && depth < 10) {
      var tag = (el.tagName || '').toLowerCase();
      var cls = ((el.className || '') + ' ' + (el.id || '')).toLowerCase();
      if (tag === 'fieldset') {
        var text = findQuestionTitle(el, control);
        return { container: el, text: text };
      }
      if (/(question|survey|quiz|exam|que|test)/.test(cls) && el.querySelectorAll(FIELD_SELECTOR).length >= 1) {
        return { container: el, text: findQuestionTitle(el, control) };
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function controlLabel(el) {
    if (!el) return '';
    if (el.labels && el.labels[0]) return normalizeLabelText(el.labels[0].textContent);
    if (el.id) {
      var explicit = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (explicit) return normalizeLabelText(explicit.textContent);
    }
    var closestLabel = el.closest && el.closest('label');
    if (closestLabel) {
      var labelText = nodeTextWithoutControls(closestLabel);
      if (labelText) return labelText;
    }
    var next = el.nextElementSibling;
    if (next) {
      var nextText = nodeTextWithoutControls(next);
      if (nextText && nextText.length <= 120) return nextText;
    }
    var prev = el.previousElementSibling;
    if (prev) {
      var prevText = nodeTextWithoutControls(prev);
      if (prevText && prevText.length <= 120) return prevText;
    }
    var parent = el.parentElement;
    var depth = 0;
    while (parent && parent !== document.body && parent !== document.documentElement && depth < 4) {
      var choiceControls = parent.querySelectorAll('input[type="radio"], input[type="checkbox"]');
      var cls = ((parent.className || '') + ' ' + (parent.id || '')).toString().toLowerCase();
      var looksLikeChoice = choiceControls.length === 1 && (
        parent.tagName === 'LI' ||
        parent.tagName === 'LABEL' ||
        /(option|choice|answer|radio|checkbox|cell|item)/.test(cls)
      );
      if (looksLikeChoice) {
        var text = nodeTextWithoutControls(parent);
        if (text && text.length <= 120) return text;
      }
      parent = parent.parentElement;
      depth++;
    }
    return '';
  }

  function getChoiceGroupControls(el, form) {
    if (!el || (el.type !== 'radio' && el.type !== 'checkbox')) return el ? [el] : [];
    var scope = form || document;
    var sameName = el.name
      ? Array.prototype.filter.call(scope.querySelectorAll('input[type="' + el.type + '"]'), function(c) { return c.name === el.name; })
      : [];
    var wrapper = findFieldWrapper(el, scope);
    if (wrapper) {
      var wrapperChoices = getVisibleControls(wrapper).filter(function(c) { return c.type === el.type; });
      if (wrapperChoices.length > sameName.length) return wrapperChoices;
    }
    if (sameName.length) return sameName;
    return [el];
  }

  function getChoiceGroupKey(controls, type) {
    return String(type || '') + ':' + controls.map(function(c) {
      return c.name || c.id || controlLabel(c) || c.value || '';
    }).join('|');
  }

  function splitChoiceValues(value) {
    if (Array.isArray(value)) return value.map(function(v) { return normalizeLabelText(v); }).filter(Boolean);
    return String(value || '')
      .split(/[,，、;；\n\r]+/)
      .map(function(v) { return normalizeLabelText(v); })
      .filter(Boolean);
  }

  function choiceTokenMatches(optionValue, optionLabel, token) {
    var value = normalizeLabelText(optionValue);
    var label = normalizeLabelText(optionLabel);
    var t = normalizeLabelText(token);
    if (!t) return false;
    if (value === t || label === t) return true;
    var lower = t.toLowerCase();
    if (value.toLowerCase() === lower || label.toLowerCase() === lower) return true;
    var norm = normalizeFieldKey(t);
    var valueNorm = normalizeFieldKey(value);
    var labelNorm = normalizeFieldKey(label);
    if ((!!value && valueNorm === norm) || (!!label && labelNorm === norm)) return true;
    var labelBase = normalizeFieldKey(label.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, ''));
    var tokenBase = normalizeFieldKey(t.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, ''));
    return !!labelBase && !!tokenBase && labelBase === tokenBase;
  }

  function choiceMatchesAny(optionValue, optionLabel, tokens) {
    return tokens.some(function(token) { return choiceTokenMatches(optionValue, optionLabel, token); });
  }

  function collectQuestionOptions(controls, type) {
    if (type === 'select') {
      var select = controls.find(function(c) { return c.tagName === 'SELECT'; });
      if (!select) return '';
      return Array.from(select.options).map(function(o) { return o.text; }).join(', ');
    }
    var typeName = type === 'radio' ? 'radio' : 'checkbox';
    return controls.filter(function(c) { return c.type === typeName; })
      .map(function(c) { return (controlLabel(c) || c.value) + ':' + c.value; })
      .join(', ');
  }

  function findQuestionGroups(container) {
    var raw = Array.from(container.querySelectorAll(SURVEY_NODE_SELECTOR));
    if (container.matches && container.matches(SURVEY_NODE_SELECTOR)) raw.unshift(container);
    var candidates = raw.filter(function(node) {
      return node.querySelectorAll(FIELD_SELECTOR).length >= 1;
    });
    function hasTitle(node) {
      return !!node.querySelector(SURVEY_TITLE_SELECTOR);
    }
    var hasAnyTitle = candidates.some(hasTitle);
    return candidates.filter(function(node) {
      if (hasAnyTitle) {
        // Drop option containers nested inside a titled question.
        if (!hasTitle(node)) {
          var insideTitled = candidates.some(function(other) {
            return other !== node && other.contains(node) && hasTitle(other);
          });
          if (insideTitled) return false;
        }
        // Drop wrappers that merely contain titled questions.
        var containsTitled = candidates.some(function(other) {
          return other !== node && node.contains(other) && hasTitle(other);
        });
        return !containsTitled;
      }
      // No title marker found: keep the innermost candidate.
      return !candidates.some(function(other) { return other !== node && node.contains(other); });
    });
  }

  function findSurveyContainer(input) {
    var el = input.parentElement;
    while (el && el !== document.documentElement) {
      var groups = findQuestionGroups(el);
      var selfIsGroup = groups.indexOf(el) !== -1;
      if (!selfIsGroup && groups.length >= 2) return el;
      var cls = ((el.className || '') + ' ' + (el.id || '')).toLowerCase();
      if (!selfIsGroup && groups.length >= 1 && /(survey|questionnaire|quiz|exam|question)/.test(cls)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function looksLikeSurvey(form) {
    if (!form) return false;
    var cls = ((form.className || '') + ' ' + (form.id || '')).toLowerCase();
    if (/survey|questionnaire|问卷|调查|quiz|exam|答题|考试|试卷|question/.test(cls)) return true;
    var text = (form.textContent || '').slice(0, 20000).toLowerCase();
    var marker = /问卷|调查|满意度|答题|考试|试卷|questionnaire|survey|quiz|exam/i;
    var qNodes = form.querySelectorAll(SURVEY_NODE_SELECTOR);
    var meaningful = 0;
    for (var i = 0; i < qNodes.length; i++) {
      if (qNodes[i].querySelectorAll(FIELD_SELECTOR).length >= 1) meaningful++;
    }
    var radioNames = new Set();
    form.querySelectorAll('input[type="radio"]').forEach(function(r) { if (r.name) radioNames.add(r.name); });
    return (marker.test(text) && meaningful >= 1) || (meaningful >= 2 && (radioNames.size >= 2 || marker.test(text)));
  }

  function extractSurveyFields(form) {
    var allControls = getVisibleControls(form);
    var groups = findQuestionGroups(form);
    return groups.map(function(group, gi) {
      var controls = allControls.filter(function(c) { return group.contains(c); });
      if (!controls.length) return null;
      var first = controls[0];
      var type = controls.some(function(c) { return c.type === 'radio'; }) ? 'radio'
        : controls.some(function(c) { return c.type === 'checkbox'; }) ? 'checkbox'
        : controls.some(function(c) { return c.tagName === 'SELECT'; }) ? 'select'
        : controls.some(function(c) { return c.tagName === 'TEXTAREA'; }) ? 'textarea'
        : controls.some(function(c) { return c.isContentEditable; }) ? 'contenteditable'
        : 'text';
      var question = findQuestionTitle(group, first) || findLabel(first, form) || first.placeholder || first.name || '';
      var optionText = collectQuestionOptions(controls, type);
      var controlIndexes = controls.map(function(c) { return allControls.indexOf(c); }).filter(function(i) { return i >= 0; });
      var questionSummary = summarizeLongTitle(question);
      return {
        surveyMode: true,
        questionId: gi,
        question: question,
        questionText: question,
        questionSummary: questionSummary && questionSummary !== question ? questionSummary : '',
        index: controlIndexes[0] || 0,
        controlIndexes: controlIndexes,
        tag: first.tagName.toLowerCase(),
        type: type,
        name: first.name || first.id || '',
        id: first.id || '',
        placeholder: first.placeholder || '',
        label: question,
        labelSummary: questionSummary && questionSummary !== question ? questionSummary : '',
        radioOptions: type === 'radio' ? optionText : '',
        checkboxOptions: type === 'checkbox' ? optionText : '',
        options: type === 'select' ? optionText : '',
        required: controls.some(function(c) { return c.required; }),
      };
    }).filter(Boolean);
  }

  function resetButton(btn, surveyMode) {
    if (!btn) return;
    btn.classList.remove('aff-loading');
    btn.innerHTML = surveyMode
      ? '<span class="aff-icon">\u270d</span> \u95ee\u5377\u7b54\u9898'
      : '<span class="aff-icon">\u2728</span> AI \u586b\u5145';
  }

  function setFillLoadingText(overlay, title, detail) {
    if (!overlay) return;
    var titleEl = overlay.querySelector('.aff-fill-loading-title');
    var detailEl = overlay.querySelector('.aff-fill-loading-detail');
    if (titleEl) titleEl.textContent = title || '';
    if (detailEl) detailEl.textContent = detail || '';
  }

  function showFillLoading(surveyMode, count) {
    hideFillLoading();
    var overlay = document.createElement('div');
    overlay.className = 'aff-fill-loading-overlay';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML =
      '<div class="aff-fill-loading-panel">' +
        '<span class="aff-fill-loading-spinner"></span>' +
        '<div class="aff-fill-loading-copy">' +
          '<div class="aff-fill-loading-title"></div>' +
          '<div class="aff-fill-loading-detail"></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    fillLoadingOverlay = overlay;
    setFillLoadingText(
      overlay,
      surveyMode ? '\u6b63\u5728\u8bc6\u522b\u9898\u76ee...' : '\u6b63\u5728\u8bc6\u522b\u5b57\u6bb5...',
      surveyMode ? ('\u5df2\u627e\u5230 ' + count + ' \u4e2a\u9898\u76ee') : ('\u5df2\u627e\u5230 ' + count + ' \u4e2a\u5b57\u6bb5')
    );
    return overlay;
  }

  function hideFillLoading(overlay) {
    var target = overlay || fillLoadingOverlay;
    if (!target) return;
    if (target === fillLoadingOverlay) fillLoadingOverlay = null;
    target.remove();
  }

  function createButton(form) {
    const btn = document.createElement('div');
    btn.className = 'aff-btn';
    btn.innerHTML = '<span class="aff-icon">\u2728</span> AI \u586b\u5145';
    btn.title = 'AI \u667a\u80fd\u586b\u5145\u6b64\u8868\u5355';
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await handleFill(form, btn);
    });

    btn.addEventListener('mouseenter', () => {
      clearTimeout(hideTimer);
    });

    btn.addEventListener('mouseleave', (e) => {
      if (activeForm && activeForm.contains(e.relatedTarget)) return;
      scheduleHide();
    });
    document.body.appendChild(btn);
    positionButton(btn, form);
    return btn;
  }

  function positionButton(btn, form) {
    const rect = form.getBoundingClientRect();
    btn.style.top = (rect.top + window.scrollY - 2) + 'px';
    btn.style.left = (rect.right + window.scrollX + 8) + 'px';
  }

  function showButtonForForm(form) {
    if (!isEnabled) return;
    clearTimeout(hideTimer);
    if (currentBtn) { currentBtn.remove(); currentBtn = null; }
    ensureListeners(form);
    const surveyMode = looksLikeSurvey(form);
    const fields = surveyMode ? extractSurveyFields(form) : extractFields(form);
    if (fields.length === 0) return;
    if (!surveyMode) attachLearningListener(form);
    currentBtn = createButton(form);
    if (surveyMode) {
      currentBtn.setAttribute('data-survey', '1');
      currentBtn.innerHTML = '<span class="aff-icon">\u270d</span> \u95ee\u5377\u7b54\u9898';
      currentBtn.title = 'AI \u667a\u80fd\u4f5c\u7b54\u6b64\u95ee\u5377/\u8bd5\u5377';
    }
    activeForm = form;
    triggerGlow(form);
    currentBtn.classList.add('aff-visible');
  }

  function hideButton() {
    clearTimeout(hideTimer);
    if (currentBtn) {
      currentBtn.classList.remove('aff-visible');
      var btn = currentBtn;
      currentBtn = null;
      setTimeout(() => {
        btn.remove();
      }, 200);
    }
    activeForm = null;
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideButton, 120);
  }

  function ensureListeners(container) {
    if (attachedContainers.has(container)) return;
    attachedContainers.add(container);
    container.addEventListener('mouseleave', function(e) {
      if (currentBtn && currentBtn.contains(e.relatedTarget)) return;
      scheduleHide();
    });
  }

  // Per-form mouseenter/mouseleave — clean and predictable
  function attachToForm(form) {
    if (attachedContainers.has(form)) return;
    attachedContainers.add(form);
    form.addEventListener('mouseenter', () => {
      if (!isEnabled) return;
      if (activeForm === form) return;
      hideButton();
      showButtonForForm(form);
    });
    form.addEventListener('mouseleave', (e) => {
      if (currentBtn && currentBtn.contains(e.relatedTarget)) return;
      scheduleHide();
    });
  }

  document.querySelectorAll('form, [role="form"]').forEach(attachToForm);

  var attachScheduled = false;
  function scheduleFormAttach() {
    if (attachScheduled) return;
    attachScheduled = true;
    requestAnimationFrame(function() {
      attachScheduled = false;
      document.querySelectorAll('form, [role="form"]').forEach(attachToForm);
    });
  }
  new MutationObserver(scheduleFormAttach).observe(document.documentElement, { childList: true, subtree: true });

  function findFormContainer(input) {
    var el = input.parentElement;
    var pageInputCount = document.querySelectorAll(FIELD_SELECTOR).length;
    while (el && el !== document.body && el !== document.documentElement) {
      var count = el.querySelectorAll(FIELD_SELECTOR).length;
      if (count >= 2) return el;
      if (count === 1 && pageInputCount === 1) return el;
      var cls = (el.className || '').toString().toLowerCase();
      if (/login|sign|form|register|auth|account|modal/.test(cls) && count >= 1) return el;
      el = el.parentElement;
    }
    return document.body;
  }

  document.addEventListener('focusin', function(e) {
    if (!isEnabled) return;
    if (activeForm && activeForm.contains(e.target)) return;
    var input = e.target.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]');
    if (!input) return;
    var t = input.type;
    if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'reset') return;
    if (isSensitiveField(input)) return;
    var container = input.closest('form, [role="form"]');
    if (!container) container = findSurveyContainer(input);
    if (!container) container = findFormContainer(input);
    if (!container || container === activeForm) return;
    hideButton();
    showButtonForForm(container);
  });

  document.addEventListener('contextmenu', function(e) {
    var target = e.target;
    lastRightClickedField = target && target.closest ? target.closest(FIELD_SELECTOR) : null;
  }, true);

  let scrollTicking = false;
  window.addEventListener('scroll', () => {
    if (!scrollTicking) {
      requestAnimationFrame(() => {
        if (currentBtn && activeForm) positionButton(currentBtn, activeForm);
        scrollTicking = false;
      });
      scrollTicking = true;
    }
  }, { passive: true });

  window.addEventListener('resize', () => {
    if (currentBtn && activeForm) positionButton(currentBtn, activeForm);
  });

  function isFillableElement(el) {
    if (!el || !el.closest) return false;
    if (el.disabled || el.readOnly || isSensitiveField(el)) return false;
    if (el.isContentEditable) return true;
    var tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      var t = (el.type || '').toLowerCase();
      return ['hidden', 'submit', 'button', 'reset', 'image', 'file'].indexOf(t) === -1;
    }
    return false;
  }

  function pickFieldForElement(fields, el, form, surveyMode) {
    if (!el || !fields || !fields.length) return null;
    if (surveyMode) {
      var allControls = getVisibleControls(form);
      var ci = allControls.indexOf(el);
      if (ci >= 0) {
        for (var i = 0; i < fields.length; i++) {
          var idxs = fields[i].controlIndexes || [];
          if (idxs.indexOf(ci) !== -1) return fields[i];
        }
      }
      return null;
    }
    var rawList = getVisibleControls(form);
    var ri = rawList.indexOf(el);
    if (ri >= 0) {
      for (var j = 0; j < fields.length; j++) {
        if (fields[j].index === ri) return fields[j];
      }
    }
    for (var k = 0; k < fields.length; k++) {
      var name = el.name || el.id || '';
      if (name && (fields[k].name === name || fields[k].id === name)) return fields[k];
    }
    return null;
  }

  // ===== AI Fill Logic =====
  async function handleFill(form, btn, singleEl, surveyModeOverride) {
    const surveyMode = surveyModeOverride !== undefined ? surveyModeOverride : (btn && btn.getAttribute('data-survey') === '1');
    const allFields = surveyMode ? extractSurveyFields(form) : extractFields(form);
    let fields = allFields;
    if (singleEl) {
      const picked = pickFieldForElement(allFields, singleEl, form, surveyMode);
      fields = picked ? [picked] : [];
    }
    if (!fields || fields.length === 0) {
      showToast('未检测到可填充的表单字段', true);
      return;
    }
    btn.classList.add('aff-loading');
    btn.innerHTML = '<span class="aff-spinner"></span> 识别字段...';
    var fillLoading = showFillLoading(surveyMode, fields.length);
    var loadingStage = setTimeout(function() {
      if (btn.classList.contains('aff-loading')) btn.innerHTML = '<span class="aff-spinner"></span> AI 生成中...';
      setFillLoadingText(
        fillLoading,
        surveyMode ? 'AI \u6b63\u5728\u751f\u6210\u4f5c\u7b54...' : 'AI \u6b63\u5728\u751f\u6210\u586b\u5145\u5185\u5bb9...',
        '\u8bf7\u7a0d\u5019\uff0c\u7ed3\u679c\u4f1a\u81ea\u52a8\u5f39\u51fa'
      );
    }, 400);
    try {
      const storage = await chrome.storage.sync.get(['apiEndpoint','apiModel','apiProvider','aiRecommend','licenseKey']);
      const localData = await new Promise(function(resolve) {
        chrome.storage.local.get(['profile', 'apiKey'], function(d) { resolve(d || {}); });
      });
      storage.profile = localData.profile || {};
      storage.apiKey = localData.apiKey || '';
      if ((!storage.apiKey || !storage.apiEndpoint)) {
        showToast('请先在扩展设置中配置 API Key', true);
        return;
      }
      const profile = storage.profile || {};
      const profileForAI = profileWithoutSensitiveValues(profile);
      const aiRecommendOn = storage.aiRecommend === true;
      const recommendMode = surveyMode || aiRecommendOn;
      console.log('[AIFF] Profile sent to AI:', JSON.stringify(redactProfileForLog(profileForAI)));
      let effectiveRecommendMode = recommendMode;
      let rawResult;
      setFillLoadingText(
        fillLoading,
        surveyMode ? 'AI \u6b63\u5728\u751f\u6210\u4f5c\u7b54...' : 'AI \u6b63\u5728\u751f\u6210\u586b\u5145\u5185\u5bb9...',
        surveyMode ? ('\u6b63\u5728\u5904\u7406 ' + fields.length + ' \u4e2a\u9898\u76ee') : ('\u6b63\u5728\u5904\u7406 ' + fields.length + ' \u4e2a\u5b57\u6bb5')
      );
      try {
        rawResult = await callAI(storage, fields, profileForAI, recommendMode, surveyMode);
      } catch (err) {
        const msg = err && err.message ? err.message : '';
        if (!surveyMode && recommendMode && aiRecommendOn && /(quota_exhausted|rate_limited|pro_required|license_revoked|license_expired|license_not_activated|device_not_bound|device_mismatch|revoked|expired)/.test(msg)) {
          showToast(/(pro_required|license_revoked|license_expired|license_not_activated|device_not_bound|device_mismatch|revoked|expired)/.test(msg) ? 'Pro 权益不可用，已切换为档案匹配填充' : 'AI 推荐次数已用完，已切换为档案匹配填充', false);
          effectiveRecommendMode = false;
          setFillLoadingText(fillLoading, '\u6b63\u5728\u6539\u7528\u6863\u6848\u5339\u914d...', '\u5df2\u4e3a\u4f60\u5207\u6362\u5230\u53ef\u7528\u65b9\u5f0f');
          rawResult = await callAI(storage, fields, profileForAI, false, false);
        } else {
          throw err;
        }
      }
      const result = normalizeResultKeys(fields, rawResult);
      filterPasswordResults(fields, result, profile);
      mergePasswordProfileResults(fields, result, profile);
      filterSensitiveResults(fields, result, profile);
      mergeSensitiveProfileResults(fields, result, profile);
      if (!result || Object.keys(result).length === 0) {
        showToast('AI 未返回有效结果，请重试', true);
        return;
      }
      if (!surveyMode && !effectiveRecommendMode && aiRecommendOn) {
        const profileVals = Object.keys(profile).map(function(k) { return profile[k]; }).filter(function(v) { return v && String(v).length > 0; });
        Object.keys(result).forEach(function(k) {
          if (!profileVals.some(function(pv) { return pv === result[k]; })) delete result[k];
        });
        if (Object.keys(result).length === 0) {
          showToast('档案中没有匹配字段', true);
          return;
        }
      }
      if (previewMode) {
        hideFillLoading(fillLoading);
        fillLoading = null;
        await showPreview(fields, result, form, btn, profile, surveyMode);
      } else {
        applyFill(fields, result, form);
        if (!surveyMode) autoLearnFromAI(result, profile, fields);
        incrementDailyCount();
        if (!surveyMode) attachLearningListener(form);
        showToast('已填充 ' + Object.keys(result).length + ' 个字段');
      }
    } catch (err) {
      console.error('AI Form Filler error:', err);
      showToast('填充失败: ' + (err.message || '未知错误'), true);
    } finally {
      clearTimeout(loadingStage);
      hideFillLoading(fillLoading);
      resetButton(btn, surveyMode);
    }
  }

  async function callAI(storage, fields, profile, recommendMode, surveyMode) {
    return new Promise(function(resolve, reject) {
      function doSend() {
        chrome.runtime.sendMessage({
          type: 'callAI',
          aiRecommend: recommendMode,
          apiEndpoint: storage.apiEndpoint,
          apiProvider: storage.apiProvider,
          apiKey: storage.apiKey,
          apiModel: storage.apiModel,
          fields: fields,
          profile: profile,
          surveyMode: surveyMode === true,
        }, function(response) {
          var err = chrome.runtime.lastError;
          if (err) {
            // Context invalidated - extension was reloaded, just ask user to refresh
            if (err.message && err.message.indexOf('context invalidated') !== -1) {
              showToast('插件已更新，请刷新页面后重试 (F5)', true);
              reject(new Error('Extension reloaded. Please refresh the page.'));
            } else {
              reject(new Error(err.message));
            }
          } else if (response && response.error) {
            reject(new Error(response.error));
          } else if (response && response.result) {
            resolve(response.result);
          } else {
            reject(new Error('AI 调用返回异常'));
          }
        });
      }
      doSend();
    });
  }

  function getSelectedText(fallback) {
    var text = String(fallback || '').trim();
    if (text) return text;
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      text = sel ? String(sel.toString() || '').trim() : '';
    } catch (e) {
      text = '';
    }
    return text;
  }

  function collapsePreviewText(text, maxLen) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    if (s.length <= maxLen) return s;
    return s.slice(0, maxLen - 1) + '\u2026';
  }

  async function callAskSelectionAI(storage, selectionText) {
    return new Promise(function(resolve, reject) {
      chrome.runtime.sendMessage({
        type: 'askSelectionAI',
        apiEndpoint: storage.apiEndpoint,
        apiProvider: storage.apiProvider,
        apiKey: storage.apiKey,
        apiModel: storage.apiModel,
        selectionText: selectionText,
      }, function(response) {
        var err = chrome.runtime.lastError;
        if (err) {
          if (err.message && err.message.indexOf('context invalidated') !== -1) {
            showToast('\u63d2\u4ef6\u5df2\u66f4\u65b0\uff0c\u8bf7\u5237\u65b0\u9875\u9762\u540e\u91cd\u8bd5 (F5)', true);
            reject(new Error('Extension reloaded. Please refresh the page.'));
          } else {
            reject(new Error(err.message));
          }
        } else if (response && response.error) {
          reject(new Error(response.error));
        } else if (response && response.result) {
          resolve(response.result);
        } else {
          reject(new Error('AI returned an invalid answer.'));
        }
      });
    });
  }

  async function getAskApiStorage() {
    const storage = await chrome.storage.sync.get(['apiEndpoint','apiModel','apiProvider']);
    const localData = await new Promise(function(resolve) {
      chrome.storage.local.get(['apiKey'], function(d) { resolve(d || {}); });
    });
    storage.apiKey = localData.apiKey || '';
    if (!storage.apiKey || !storage.apiEndpoint) {
      throw new Error('\u8bf7\u5148\u5728\u6269\u5c55\u8bbe\u7f6e\u4e2d\u914d\u7f6e API Key');
    }
    return storage;
  }

  function renderInlineMarkdown(text) {
    var s = String(text || '');
    var out = '';
    var last = 0;
    s.replace(/`([^`\n]+)`/g, function(match, code, offset) {
      out += escapeHtml(s.slice(last, offset));
      out += '<code class="aff-md-inline-code">' + escapeHtml(code) + '</code>';
      last = offset + match.length;
      return match;
    });
    out += escapeHtml(s.slice(last));
    return out;
  }

  function isMarkdownTableSeparator(line) {
    var cells = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
    if (cells.length < 2) return false;
    return cells.every(function(cell) {
      return /^:?-{3,}:?$/.test(cell.trim());
    });
  }

  function splitMarkdownTableRow(line) {
    return String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function(cell) {
      return cell.trim();
    });
  }

  function renderMarkdownTable(lines) {
    var header = splitMarkdownTableRow(lines[0]);
    var bodyRows = lines.slice(2).map(splitMarkdownTableRow);
    var html = '<div class="aff-md-table-wrap"><table class="aff-md-table"><thead><tr>';
    header.forEach(function(cell) {
      html += '<th>' + renderInlineMarkdown(cell) + '</th>';
    });
    html += '</tr></thead><tbody>';
    bodyRows.forEach(function(row) {
      html += '<tr>';
      for (var i = 0; i < header.length; i++) {
        html += '<td>' + renderInlineMarkdown(row[i] || '') + '</td>';
      }
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  function renderMarkdownTextBlock(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var html = '';
    var i = 0;
    function isListLine(line) {
      return /^\s*(?:[-*]|\d+\.)\s+/.test(line || '');
    }
    while (i < lines.length) {
      if (!String(lines[i] || '').trim()) {
        i++;
        continue;
      }
      if (i + 1 < lines.length && lines[i].indexOf('|') !== -1 && isMarkdownTableSeparator(lines[i + 1])) {
        var tableLines = [lines[i], lines[i + 1]];
        i += 2;
        while (i < lines.length && lines[i].indexOf('|') !== -1 && String(lines[i]).trim()) {
          tableLines.push(lines[i]);
          i++;
        }
        html += renderMarkdownTable(tableLines);
        continue;
      }
      if (isListLine(lines[i])) {
        html += '<ul class="aff-md-list">';
        while (i < lines.length && isListLine(lines[i])) {
          html += '<li>' + renderInlineMarkdown(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, '')) + '</li>';
          i++;
        }
        html += '</ul>';
        continue;
      }
      var paragraph = [];
      while (i < lines.length && String(lines[i] || '').trim() && !isListLine(lines[i]) && !(i + 1 < lines.length && lines[i].indexOf('|') !== -1 && isMarkdownTableSeparator(lines[i + 1]))) {
        paragraph.push(lines[i]);
        i++;
      }
      html += '<p class="aff-md-p">' + renderInlineMarkdown(paragraph.join('\n')).replace(/\n/g, '<br>') + '</p>';
    }
    return html;
  }

  function renderAskMarkdown(text) {
    var raw = String(text || '').replace(/\r\n?/g, '\n');
    var html = '';
    var last = 0;
    raw.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, function(match, lang, code, offset) {
      html += renderMarkdownTextBlock(raw.slice(last, offset));
      var label = String(lang || '').trim().split(/\s+/)[0];
      html += '<pre class="aff-md-codeblock">';
      if (label) html += '<div class="aff-md-code-lang">' + escapeHtml(label) + '</div>';
      html += '<code>' + escapeHtml(code.replace(/\n$/, '')) + '</code></pre>';
      last = offset + match.length;
      return match;
    });
    html += renderMarkdownTextBlock(raw.slice(last));
    return html || '<p class="aff-md-p"></p>';
  }

  function showAskPreview(selectionText, answer) {
    return new Promise(function(resolve) {
      var overlay = document.createElement('div');
      overlay.className = 'aff-preview-overlay aff-ask-overlay';
      var renderedAnswer = renderAskMarkdown(answer);
      overlay.innerHTML = '<div class="aff-preview aff-ask-preview">' +
        '<h3><span class="aff-drag-grip">\u283f</span>\u968f\u5904\u95ee</h3>' +
        '<div class="aff-preview-item aff-ask-item">' +
          '<label class="aff-preview-label" for="aff-ask-question">\u95ee\u9898</label>' +
          '<textarea id="aff-ask-question" class="aff-ask-question" rows="4">' + escapeHtml(selectionText) + '</textarea>' +
          '<button class="aff-copy-btn" data-copy="source" title="\u590d\u5236\u9009\u4e2d\u5185\u5bb9">&#9112;</button>' +
        '</div>' +
        '<div class="aff-preview-item aff-ask-item aff-ask-answer-item">' +
          '<span class="aff-preview-label">AI \u56de\u7b54</span>' +
          '<div class="aff-preview-value aff-ask-answer aff-markdown">' + renderedAnswer + '</div>' +
          '<button class="aff-copy-btn" data-copy="answer" title="\u590d\u5236\u56de\u7b54">&#9112;</button>' +
        '</div>' +
        '<div class="aff-preview-actions">' +
          '<button id="aff-cancel">\u5173\u95ed</button>' +
          '<button id="aff-reanswer">\u91cd\u7b54</button>' +
          '<button id="aff-confirm" class="aff-primary">\u590d\u5236\u56de\u7b54</button>' +
        '</div>' +
      '</div>';
      document.body.appendChild(overlay);
      var currentQuestion = selectionText;
      var currentAnswer = answer;
      var closed = false;
      function cleanupActiveAskPreview() { close(false); }
      function close(value) {
        if (closed) return;
        closed = true;
        overlay.remove();
        clearActivePreviewCleanup(cleanupActiveAskPreview);
        resolve(value);
      }
      setActivePreviewCleanup(cleanupActiveAskPreview);
      enablePreviewMinimize(overlay, '\u968f\u5904\u95ee', function() { close(false); });
      makeDraggablePreview(overlay.querySelector('.aff-preview'));
      var questionEl = overlay.querySelector('#aff-ask-question');
      var answerEl = overlay.querySelector('.aff-ask-answer');
      var reanswerBtn = overlay.querySelector('#aff-reanswer');
      var copyAnswerBtn = overlay.querySelector('#aff-confirm');
      overlay.querySelector('#aff-cancel').onclick = function() { close(false); };
      overlay.querySelector('#aff-confirm').onclick = function() {
        navigator.clipboard.writeText(currentAnswer).catch(function() {});
        showToast('\u5df2\u590d\u5236 AI \u56de\u7b54');
      };
      reanswerBtn.onclick = async function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (closed) return;
        var nextQuestion = String(questionEl.value || '').trim();
        if (!nextQuestion) {
          showToast('\u8bf7\u5148\u8f93\u5165\u8981\u8be2\u95ee\u7684\u5185\u5bb9', true);
          return;
        }
        reanswerBtn.disabled = true;
        copyAnswerBtn.disabled = true;
        answerEl.classList.add('aff-ask-answer-loading');
        answerEl.innerHTML = '<p class="aff-md-p">\u6b63\u5728\u91cd\u65b0\u751f\u6210...</p>';
        try {
          const storage = await getAskApiStorage();
          const data = await callAskSelectionAI(storage, nextQuestion);
          currentQuestion = data.question || nextQuestion;
          currentAnswer = data.answer || '';
          questionEl.value = currentQuestion;
          answerEl.innerHTML = renderAskMarkdown(currentAnswer);
          showToast('\u5df2\u91cd\u65b0\u751f\u6210');
        } catch (err) {
          answerEl.innerHTML = renderAskMarkdown(currentAnswer);
          showToast('\u91cd\u7b54\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
        } finally {
          answerEl.classList.remove('aff-ask-answer-loading');
          reanswerBtn.disabled = false;
          copyAnswerBtn.disabled = false;
        }
      };
      overlay.querySelectorAll('.aff-copy-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
          e.stopPropagation();
          e.preventDefault();
          var value = btn.getAttribute('data-copy') === 'source' ? (questionEl.value || currentQuestion) : currentAnswer;
          navigator.clipboard.writeText(value).catch(function() {});
          showToast('\u5df2\u590d\u5236');
        });
      });
      questionEl.addEventListener('click', function(e) { e.stopPropagation(); });
      answerEl.addEventListener('click', function(e) {
        e.stopPropagation();
        e.preventDefault();
        showFullTextPopup(currentAnswer, { title: 'AI \u56de\u7b54', markdown: true });
      });
    });
  }

  async function handleAskSelection(selectionTextFromMenu) {
    var selectionText = getSelectedText(selectionTextFromMenu);
    if (!selectionText) {
      showToast('\u8bf7\u5148\u9009\u4e2d\u8981\u8be2\u95ee\u7684\u6587\u5b57', true);
      return;
    }
    var askLoading = showFillLoading(false, 1);
    setFillLoadingText(
      askLoading,
      'AI \u6b63\u5728\u5206\u6790\u9009\u4e2d\u5185\u5bb9...',
      '\u8bf7\u7a0d\u5019\uff0c\u56de\u7b54\u4f1a\u663e\u793a\u5728\u9884\u89c8\u754c\u9762'
    );
    try {
      const storage = await getAskApiStorage();
      const data = await callAskSelectionAI(storage, selectionText);
      hideFillLoading(askLoading);
      askLoading = null;
      await showAskPreview(data.question || selectionText, data.answer || '');
    } catch (err) {
      console.error('AI Form Filler ask error:', err);
      var msg = err && err.message === 'no_selection'
        ? '\u8bf7\u5148\u9009\u4e2d\u8981\u8be2\u95ee\u7684\u6587\u5b57'
        : '\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef');
      showToast(msg, true);
    } finally {
      hideFillLoading(askLoading);
    }
  }


  function normalizeFieldKey(s) {
    return String(s || '').toLowerCase().replace(/[\s:：*（）()\-_/\\]+/g, '');
  }

  function findFieldByKey(fields, key) {
    if (!fields || !fields.length) return null;
    var raw = String(key || '').trim();
    var idx = parseInt(raw, 10);
    if (!isNaN(idx) && String(idx) === raw && idx >= 0 && idx < fields.length) return fields[idx];
    var hit = fields.find(function(f) { return f.name === raw || f.id === raw; });
    if (hit) return hit;
    var norm = normalizeFieldKey(raw);
    if (!norm) {
      if (fields.length === 1) return fields[0];
      return null;
    }
    hit = fields.find(function(f) {
      return (f.name && normalizeFieldKey(f.name) === norm) ||
             (f.id && normalizeFieldKey(f.id) === norm) ||
             (f.placeholder && normalizeFieldKey(f.placeholder) === norm) ||
             (f.label && normalizeFieldKey(f.label) === norm);
    });
    if (hit) return hit;
    hit = fields.find(function(f) {
      var ph = normalizeFieldKey(f.placeholder);
      var lb = normalizeFieldKey(f.label);
      return (ph && (ph.indexOf(norm) !== -1 || norm.indexOf(ph) !== -1)) ||
             (lb && (lb.indexOf(norm) !== -1 || norm.indexOf(lb) !== -1));
    });
    return hit || null;
  }

  function normalizeResultKeys(fields, result) {
    var out = {};
    var keys = Object.keys(result || {});
    for (var i = 0; i < keys.length; i++) {
      var field = findFieldByKey(fields, keys[i]);
      if (!field) continue;
      out[String(fields.indexOf(field))] = result[keys[i]];
    }
    if (Object.keys(out).length === 0 && keys.length === 1 && fields.length === 1) {
      var v = result[keys[0]];
      if (v !== undefined && v !== null && v !== '') out['0'] = v;
    }
    return out;
  }

  function applyFill(fields, result, form) {
    const inputArr = getVisibleControls(form);
    const nativeInputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const nativeTextareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    console.log('[AIFF] applyFill called, result keys:', Object.keys(result), 'fields count:', fields.length);
    const keys = Object.keys(result);
    suppressLearningUntil = Date.now() + 500;
    for (let k = 0; k < keys.length; k++) {
      const idxStr = keys[k];
      var field = findFieldByKey(fields, idxStr);
      if (!field) continue;
      var idx = fields.indexOf(field);
      const value = result[idxStr];
      const groupEls = (field.controlIndexes || []).map(function(i) { return inputArr[i]; }).filter(Boolean);
      let el = null;
      if (groupEls.length) {
        el = groupEls[0];
      } else {
        for (let j = 0; j < inputArr.length; j++) {
          if ((inputArr[j].name === field.name || inputArr[j].id === field.name) && field.name) { el = inputArr[j]; break; }
        }
        if (!el && field.index < inputArr.length) el = inputArr[field.index];
      }
      console.log('[AIFF] filling field', idx, 'name:', field.name, 'value:', (isPasswordFieldDescriptor(field) || isSensitiveFieldDescriptor(field)) ? '********' : (typeof value === 'string' ? value.slice(0,50) : String(value).slice(0,50)));
      if (!el) continue;
      if (el.tagName === 'SELECT') {
        var selectTokens = splitChoiceValues(value);
        if (el.multiple) {
          for (var oi = 0; oi < el.options.length; oi++) {
            el.options[oi].selected = choiceMatchesAny(el.options[oi].value, el.options[oi].text || el.options[oi].textContent, selectTokens);
          }
        } else {
          var selectedValue = '';
          var opts = el.options;
          for (var oi2 = 0; oi2 < opts.length; oi2++) {
            if (choiceMatchesAny(opts[oi2].value, opts[oi2].text || opts[oi2].textContent, selectTokens)) {
              selectedValue = opts[oi2].value;
              break;
            }
          }
          if (selectedValue) el.value = selectedValue;
        }
      } else if (el.tagName === 'TEXTAREA') {
        nativeTextareaSetter.call(el, value);
      } else if (el.type === 'radio') {
        var targetTokens = splitChoiceValues(value);
        var radioGroup = groupEls.length
          ? groupEls.filter(function(c) { return c.type === 'radio'; })
          : getChoiceGroupControls(el, form).filter(function(r) { return r.type === 'radio'; });
        var target = null;
        for (var ri = 0; ri < radioGroup.length; ri++) {
          radioGroup[ri].checked = false;
          var radioLabel = controlLabel(radioGroup[ri]);
          if (choiceMatchesAny(radioGroup[ri].value, radioLabel, targetTokens)) target = radioGroup[ri];
        }
        if (target) {
          target.checked = true;
          el = target;
        } else {
          el = null;
        }
      } else if (el.type === 'checkbox') {
        var vals = splitChoiceValues(value);
        var cbs = groupEls.length
          ? groupEls.filter(function(c) { return c.type === 'checkbox'; })
          : getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'checkbox'; });
        var matchedAny = false;
        cbs.forEach(function(cb) { cb.checked = false; });
        for (var vi = 0; vi < vals.length; vi++) {
          var v = vals[vi];
          for (var cbi = 0; cbi < cbs.length; cbi++) {
            var cbLabel = controlLabel(cbs[cbi]);
            if (choiceTokenMatches(cbs[cbi].value, cbLabel, v)) { cbs[cbi].checked = true; matchedAny = true; break; }
          }
        }
        el = matchedAny ? cbs[0] : null;
      } else if (el.isContentEditable) {
        el.textContent = value;
      } else {
        nativeInputSetter.call(el, value);
      }
      if (!el) continue;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.classList.add('aff-filled');
      el.addEventListener('animationend', function() { el.classList.remove('aff-filled'); }, { once: true });

    }
  }

  function makeDraggablePreview(panel) {
    if (!panel) return;
    var header = panel.querySelector("h3");
    if (!header) return;
    var dragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0, rectW = 0, rectH = 0;
    header.addEventListener("mousedown", function(e) {
      if (e.button !== 0) return;
      var t = e.target;
      if (t && t.closest && t.closest("button, a, input, select, textarea, label")) return;
      e.preventDefault();
      var rect = panel.getBoundingClientRect();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      rectW = rect.width;
      rectH = rect.height;
      panel.style.transition = "none";
      panel.classList.add("aff-dragging");
      function onMove(ev) {
        if (!dragging) return;
        var left = origLeft + (ev.clientX - startX);
        var top = origTop + (ev.clientY - startY);
        left = Math.max(0, Math.min(left, window.innerWidth - rectW));
        top = Math.max(0, Math.min(top, window.innerHeight - rectH));
        panel.style.left = left + "px";
        panel.style.top = top + "px";
        panel.style.transform = "none";
      }
      function onUp() {
        if (!dragging) return;
        dragging = false;
        panel.classList.remove("aff-dragging");
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }

  function setActivePreviewCleanup(cleanup) {
    if (activePreviewCleanup && activePreviewCleanup !== cleanup) {
      try { activePreviewCleanup(); } catch (e) {}
    }
    activePreviewCleanup = cleanup;
  }

  function clearActivePreviewCleanup(cleanup) {
    if (activePreviewCleanup === cleanup) activePreviewCleanup = null;
  }

  function enablePreviewMinimize(overlay, title, onClose) {
    var panel = overlay ? overlay.querySelector('.aff-preview') : null;
    var header = panel ? panel.querySelector('h3') : null;
    if (!overlay || !panel || !header) return;

    var actions = document.createElement('span');
    actions.className = 'aff-preview-window-actions';
    var minimizeBtn = document.createElement('button');
    minimizeBtn.type = 'button';
    minimizeBtn.className = 'aff-preview-minimize';
    minimizeBtn.title = '\u6700\u5c0f\u5316';
    minimizeBtn.setAttribute('aria-label', '\u6700\u5c0f\u5316\u9884\u89c8');
    minimizeBtn.textContent = '\u2212';
    actions.appendChild(minimizeBtn);
    header.appendChild(actions);

    var minibar = document.createElement('div');
    minibar.className = 'aff-preview-minibar';
    minibar.hidden = true;
    var label = document.createElement('button');
    label.type = 'button';
    label.className = 'aff-preview-restore';
    label.title = '\u6062\u590d\u9884\u89c8';
    label.textContent = title || '\u9884\u89c8';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'aff-preview-minibar-close';
    closeBtn.title = '\u5173\u95ed\u9884\u89c8';
    closeBtn.setAttribute('aria-label', '\u5173\u95ed\u9884\u89c8');
    closeBtn.textContent = '\u00d7';
    minibar.appendChild(label);
    minibar.appendChild(closeBtn);
    overlay.appendChild(minibar);

    function minimize() {
      overlay.classList.add('aff-preview-minimized');
      minibar.hidden = false;
    }
    function restore() {
      overlay.classList.remove('aff-preview-minimized');
      minibar.hidden = true;
    }
    minimizeBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      minimize();
    });
    label.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      restore();
    });
    closeBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof onClose === 'function') onClose();
    });
  }
  function showPreview(fields, result, form, btn, profile, surveyMode) {
    return new Promise(function(resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'aff-preview-overlay';
      let itemsHtml = '';
      const keys = Object.keys(result);
      var profileValues = profile ? Object.values(profile).filter(function(v) { return v && v.length > 0; }) : [];
      function isFromProfile(value) {
        if (!value || !profileValues.length) return false;
        return profileValues.some(function(pv) { return pv === value; });
      }
      for (let i = 0; i < keys.length; i++) {
        const idxStr = keys[i];
        var field = findFieldByKey(fields, idxStr);
        if (!field) continue;
        const idx = fields.indexOf(field);
        const fullLabel = field.questionText || field.label || field.placeholder || field.name || '字段 ' + idx;
        const label = field.questionSummary || field.labelSummary || summarizeLongTitle(fullLabel);
        const labelTitle = fullLabel && fullLabel !== label ? ' title="' + escapeHtml(fullLabel) + '"' : '';
        var val = result[idxStr];
        if (!val) continue;
        var isPasswordPreview = isPasswordFieldDescriptor(field);
        var isSensitivePreview = isPasswordPreview || isSensitiveFieldDescriptor(field);
        var displayVal = isSensitivePreview ? '********' : val;
        var valueClass = 'aff-preview-value' + (isSensitivePreview ? ' aff-sensitive-value' : '');
        var valueAttr = isSensitivePreview ? ' data-idx="' + escapeHtml(idxStr) + '" data-hidden="true"' : '';
        var copyButton = isSensitivePreview ? '' : '<button class="aff-copy-btn" data-val="' + escapeHtml(val) + '" title="复制">&#9112;</button>';
        var revealButton = isSensitivePreview ? '<button class="aff-reveal-btn" data-idx="' + escapeHtml(idxStr) + '" aria-pressed="false" title="' + (isPasswordPreview ? '显示密码明文' : '显示敏感字段明文') + '">显示</button>' : '';
        itemsHtml += '<div class="aff-preview-item">' +
          '<input type="checkbox" class="aff-preview-check" data-idx="' + idxStr + '" checked>' +
          '<span class="aff-preview-label"' + labelTitle + '>' + escapeHtml(label) + '</span>' +
          '<span class="' + valueClass + '"' + valueAttr + '>' + escapeHtml(displayVal) + '</span>' +
          (isFromProfile(val) ? ' <span class="aff-badge aff-badge-profile">档案</span>' : ' <span class="aff-badge aff-badge-ai">AI推荐</span>') +
          revealButton +
          copyButton +
          '</div>';
      }
      overlay.innerHTML = '<div class="aff-preview">' +
        '<h3><span class="aff-drag-grip">⠿</span>' + (surveyMode ? '问卷/试卷作答预览' : '预览填充内容') + '</h3>' + itemsHtml +
        '<div class="aff-preview-actions">' +
        '<button id="aff-cancel">取消</button>' +
        '<button id="aff-confirm" class="aff-primary">确认填充</button>' +
        '</div></div>';
      document.body.appendChild(overlay);
      var closed = false;
      function cleanupActiveFillPreview() { cancelPreview(); }
      function cancelPreview() {
        if (closed) return;
        closed = true;
        overlay.remove();
        clearActivePreviewCleanup(cleanupActiveFillPreview);
        resetButton(btn, surveyMode);
        resolve(false);
      }
      setActivePreviewCleanup(cleanupActiveFillPreview);
      enablePreviewMinimize(overlay, surveyMode ? '\u95ee\u5377/\u8bd5\u5377\u9884\u89c8' : '\u9884\u89c8\u586b\u5145', cancelPreview);
      makeDraggablePreview(overlay.querySelector('.aff-preview'));
      overlay.querySelector('#aff-cancel').onclick = function() {
        cancelPreview();
      };
      overlay.querySelectorAll('.aff-copy-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
          e.stopPropagation(); e.preventDefault();
          navigator.clipboard.writeText(btn.getAttribute('data-val'));
          
        });
      });
      overlay.querySelectorAll('.aff-reveal-btn').forEach(function(revealBtn) {
        revealBtn.addEventListener('click', function(e) {
          e.stopPropagation(); e.preventDefault();
          var idx = revealBtn.getAttribute('data-idx');
          var row = revealBtn.closest('.aff-preview-item');
          var valueEl = row ? row.querySelector('.aff-preview-value') : null;
          if (!valueEl) return;
          var revealField = findFieldByKey(fields, idx);
          var isPwdReveal = revealField && isPasswordFieldDescriptor(revealField);
          var showTitle = isPwdReveal ? '显示密码明文' : '显示敏感字段明文';
          var hideTitle = isPwdReveal ? '隐藏密码明文' : '隐藏敏感字段明文';
          var isShown = revealBtn.getAttribute('aria-pressed') === 'true';
          if (isShown) {
            valueEl.textContent = '********';
            valueEl.setAttribute('data-hidden', 'true');
            revealBtn.setAttribute('aria-pressed', 'false');
            revealBtn.setAttribute('title', showTitle);
            revealBtn.textContent = '显示';
          } else {
            valueEl.textContent = result[idx] || '';
            valueEl.setAttribute('data-hidden', 'false');
            revealBtn.setAttribute('aria-pressed', 'true');
            revealBtn.setAttribute('title', hideTitle);
            revealBtn.textContent = '隐藏';
          }
        });
      });
      // Click on value to show full text
      overlay.querySelectorAll('.aff-preview-value').forEach(function(v) {
        v.addEventListener('click', function(e) { e.stopPropagation(); e.preventDefault();
          showFullTextPopup(v.textContent);
        });
      });
      overlay.querySelector('#aff-confirm').onclick = function() {
        if (closed) return;
        closed = true;
        clearActivePreviewCleanup(cleanupActiveFillPreview);
        overlay.remove();
        var filtered = {};
        var checks = overlay.querySelectorAll('.aff-preview-check');
        checks.forEach(function(cb) {
          if (cb.checked) {
            var k = cb.getAttribute('data-idx');
            if (result[k]) filtered[k] = result[k];
          }
        });
        applyFill(fields, filtered, form);
        if (!surveyMode) autoLearnFromAI(filtered, profile, fields);
        incrementDailyCount();
        if (!surveyMode) attachLearningListener(form);
        var cnt = Object.keys(filtered).length;
        showToast(surveyMode ? ('已生成 ' + cnt + ' 个作答') : ('已填充 ' + cnt + ' 个字段'));
        resolve(true);
      };
      // click-to-close removed
    });
  }


  
  
  var learningMode = false;
  var learningSetting = true;
  var suppressLearningUntil = 0;
  var learningDirtyControls = new WeakSet();
  function refreshLearningEntitlement() {
    try {
      chrome.runtime.sendMessage({ type: 'getStatus' }, function(status) {
        if (chrome.runtime.lastError || !status) return;
        if (typeof status.licenseActive === 'boolean') licenseActive = status.licenseActive === true;
        if (typeof status.aiTotalUsage === 'number') aiTotalUsage = status.aiTotalUsage;
        learningMode = learningSetting && licenseActive === true;
      });
    } catch (e) {}
  }
  chrome.storage.sync.get(['learningMode', 'licenseActive'], function(d) {
    learningSetting = d.learningMode !== false;
    learningMode = learningSetting && d.licenseActive === true;
    refreshLearningEntitlement();
  });
  chrome.storage.onChanged.addListener(function(changes) {
    if (changes.learningMode) learningSetting = changes.learningMode.newValue !== false;
    if (changes.licenseActive) licenseActive = changes.licenseActive.newValue === true;
    learningMode = learningSetting && licenseActive === true;
    if (changes.learningMode || changes.licenseActive || changes.licenseKey) refreshLearningEntitlement();
  });

  
  function attachLearningListener(form) {
    if (!form || form._learningAttached) return;
    form._learningAttached = true;
    function onLearningEvent(e) {
      var el = e.target;
      if (el && el.closest) el = el.closest(FIELD_SELECTOR);
      if (!isLearnableElement(el)) return;
      if (Date.now() < suppressLearningUntil) return;
      if (el.type === 'radio' || el.type === 'checkbox' || el.tagName === 'SELECT') {
        learnFieldDirect(el, form);
        return;
      }
      if (e.type === 'input') {
        learningDirtyControls.add(el);
        return;
      }
      if (e.type === 'focusout' && learningDirtyControls.has(el)) {
        learningDirtyControls.delete(el);
        learnFieldDirect(el, form);
      }
    }
    form.addEventListener('input', onLearningEvent, true);
    form.addEventListener('change', onLearningEvent, true);
    form.addEventListener('focusout', onLearningEvent, true);
  }

  function isLearnableElement(el) {
    if (!el || el.disabled || el.readOnly || isSensitiveField(el)) return false;
    if (el.isContentEditable) return true;
    return el.type === 'radio' ||
      el.type === 'checkbox' ||
      el.tagName === 'SELECT' ||
      el.tagName === 'TEXTAREA' ||
      el.type === 'text' ||
      el.type === 'email' ||
      el.type === 'tel' ||
      el.type === 'url' ||
      el.type === 'number' ||
      el.type === 'search';
  }

  function isGenericLearningKey(key) {
    return !key ||
      /^field[_-]?\d*$/i.test(key) ||
      /^custom[_-]?\d*$/i.test(key) ||
      /^hiddentextarea$/i.test(key);
  }

  function getLearningKeyForElement(el, form) {
    var rawKey = el ? (el.name || el.id || el.getAttribute('data-name') || '') : '';
    var label = findLabel(el, form);
    var summary = summarizeLongTitle(label);
    if (summary && el && (el.type === 'radio' || el.type === 'checkbox')) return summary;
    if (summary && (isGenericLearningKey(rawKey) || normalizeLabelText(label).length > LONG_TITLE_LIMIT)) return summary;
    if (rawKey && !isGenericLearningKey(rawKey)) return rawKey;
    if (summary) return summary;
    if (el && el.placeholder) return el.placeholder;
    return rawKey && !isGenericLearningKey(rawKey) ? rawKey : '';
  }

  function getLearningKeyForField(field) {
    if (!field) return '';
    var key = field.labelSummary || field.questionSummary || summarizeLongTitle(field.label || field.questionText || field.question || '');
    if (key) return key;
    key = field.name || field.id || '';
    return isGenericLearningKey(key) ? '' : key;
  }

  function parseChoiceOptions(optionText) {
    var map = {};
    String(optionText || '').split(/\s*,\s*/).forEach(function(part) {
      var idx = part.lastIndexOf(':');
      if (idx <= 0) return;
      var label = normalizeLabelText(part.slice(0, idx));
      var value = normalizeLabelText(part.slice(idx + 1));
      if (label && value) map[value] = label;
    });
    return map;
  }

  function normalizeChoiceLearningValue(field, value) {
    if (!field || !value) return value;
    var optionText = '';
    if (field.type === 'checkbox') optionText = field.checkboxOptions;
    else if (field.type === 'radio') optionText = field.radioOptions;
    else if (field.tag === 'select' || field.type === 'select-one' || field.type === 'select-multiple') optionText = field.selectOptions;
    else return value;
    var optionMap = parseChoiceOptions(optionText);
    if (!Object.keys(optionMap).length) return value;
    var parts = splitChoiceValues(value);
    var mapped = parts.map(function(part) {
      var clean = normalizeLabelText(part);
      return optionMap[clean] || clean;
    });
    return mapped.join(',');
  }

  function learnFieldDirect(el, form) {
    if (!learningMode) return;
    var key = getLearningKeyForElement(el, form || document);
    if (!key) return;
    var val;
    if (el.type === 'radio') {
      var scope = form || document;
      var cr = el.name ? scope.querySelector('input[type="radio"][name="' + CSS.escape(el.name) + '"]:checked') : (el.checked ? el : null);
      val = cr ? (controlLabel(cr) || cr.value) : (controlLabel(el) || el.value);
    } else if (el.type === 'checkbox') {
      var cbs = getChoiceGroupControls(el, form || document).filter(function(c) { return c.type === 'checkbox' && c.checked; });
      var cbVals = [];
      cbs.forEach(function(c) { cbVals.push(controlLabel(c) || c.value || 'checked'); });
      val = cbVals.join(',');
    } else if (el.tagName === 'SELECT') {
      var selectedOptions = Array.from(el.selectedOptions || []).map(function(o) {
        return normalizeLabelText(o.text || o.textContent) || o.value;
      });
      val = selectedOptions.join(',');
    } else if (el.isContentEditable) {
      val = (el.textContent || '').trim();
    } else {
      val = el.value.trim();
    }
    if (!val || val.length < 1 || val.length > 2000) return;
    chrome.storage.local.get(['profile'], function(d) {
      var profile = d.profile || {};
      if (profile[key] === val) return;
      if (!canAddProfileKey(profile, key)) {
        showToast('自定义档案字段已达 100 个，未继续学习新字段', true);
        return;
      }
      profile[key] = String(val);
      chrome.storage.local.set({ profile: profile }, function() {
        var shortVal = String(val).length > 60 ? String(val).slice(0, 57) + '...' : String(val);
        showToast('已学习: ' + key + ' = ' + shortVal);
      });
    });
  }

  function autoLearnFromAI(result, profile, fields) {
    if (!learningMode || !profile) return;
    if (fields && fields[0] && fields[0].surveyMode) return;
    if (!licenseActive && getAiTotalCount() >= FREE_AI_TOTAL_LIMIT) return;
    var learned = 0;
    var updated = 0;
    var customCount = getCustomProfileFieldCount(profile);
    var profileVals = Object.values(profile).filter(function(v) { return v && String(v).length > 0; });
    Object.keys(result).forEach(function(k) {
      var val = result[k];
      if (!val || String(val).length < 1 || String(val).length > 2000) return;
      if (profileVals.some(function(pv) { return String(pv) === String(val); })) return;
      // Find field by index or name
      var field = fields ? (fields[k] || fields.find(function(f) { return f.name === k; })) : null;
      if (field && isSensitiveFieldDescriptor(field)) return;
      var key = getLearningKeyForField(field);
      if (!key) return;
      val = normalizeChoiceLearningValue(field, val);
      var hasKey = Object.prototype.hasOwnProperty.call(profile, key);
      if (!hasKey) {
        if (!isDefaultProfileKey(key) && customCount >= CUSTOM_PROFILE_FIELD_LIMIT) return;
        profile[key] = String(val);
        if (!isDefaultProfileKey(key)) customCount++;
        learned++;
      } else if (profile[key] !== String(val)) {
        profile[key] = String(val);
        updated++;
      }
    });
    if (learned > 0 || updated > 0) {
      chrome.storage.local.set({ profile: profile }, function() {
        var msg = learned > 0 && updated > 0
          ? ('已学习 ' + learned + ' 个字段，更新 ' + updated + ' 个字段')
          : learned > 0
            ? ('已学习 ' + learned + ' 个 AI 生成字段')
            : ('已更新 ' + updated + ' 个已学习字段');
        showToast(msg);
      });
    }
  }

  function incrementDailyCount() {
    dailyCount++;
    chrome.storage.sync.set({ totalCount: dailyCount });
  }

  function showFullTextPopup(text, options) {
    var opts = options || {};
    var title = opts.title || '\u5b8c\u6574\u5185\u5bb9';
    var bodyClass = 'aff-text-popup-body' + (opts.markdown ? ' aff-markdown aff-text-popup-markdown' : '');
    var bodyHtml = opts.markdown ? renderAskMarkdown(text) : escapeHtml(text);
    var popup = document.createElement('div');
    popup.className = 'aff-text-popup-overlay';
    popup.innerHTML = '<div class="aff-text-popup"><div class="aff-text-popup-header">完整内容<button class="aff-text-popup-close">&times;</button></div><div class="aff-text-popup-body">' + escapeHtml(text) + '</div></div>';
    popup.innerHTML = '<div class="aff-text-popup"><div class="aff-text-popup-header">' + escapeHtml(title) + '<button class="aff-text-popup-close">&times;</button></div><div class="' + bodyClass + '">' + bodyHtml + '</div></div>';
    document.body.appendChild(popup);
    popup.querySelector('.aff-text-popup-close').onclick = function() { popup.remove(); };
    popup.addEventListener('click', function(e) { if (e.target === popup) popup.remove(); });
  }
function showToast(msg, isError) {
    const toast = document.createElement('div');
    toast.className = 'aff-toast' + (isError ? ' aff-error' : '');
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(function() { toast.remove(); }, 2500);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  
  // Keyboard shortcut handler
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'triggerAskSelection') {
      handleAskSelection(msg.selectionText || '').catch(function(err) {
        showToast('\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
      });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'triggerFill') {
      var selectedText = getSelectedText('');
      if (selectedText) {
        handleAskSelection(selectedText).catch(function(err) {
          showToast('\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
        });
        sendResponse({ ok: true, mode: 'ask' });
        return;
      }
      if (msg.source === 'contextMenu') {
        var rightClicked = lastRightClickedField;
        if (!rightClicked || !isFillableElement(rightClicked)) {
          var activeEl = document.activeElement;
          rightClicked = activeEl && activeEl.closest ? activeEl.closest(FIELD_SELECTOR) : null;
        }
        if (!rightClicked || !isFillableElement(rightClicked)) {
          showToast('请先右键点击需要填充的输入框', true);
          sendResponse({ ok: false });
          return;
        }
        var singleForm = rightClicked.closest('form, [role="form"]') || findFormContainer(rightClicked);
        if (!singleForm) {
          showToast('未检测到可填充的表单', true);
          sendResponse({ ok: false });
          return;
        }
        var singleBtn = currentBtn || {
          classList: { add: function() {}, remove: function() {} },
          innerHTML: '',
          getAttribute: function() { return null; }
        };
        handleFill(singleForm, singleBtn, rightClicked, looksLikeSurvey(singleForm));
        sendResponse({ ok: true });
        return;
      }
      var form = activeForm || document.querySelector('form');
      if (!form) {
        showToast('未检测到表单，请先点击表单区域', true);
        sendResponse({ ok: false });
        return;
      }
      var btn = currentBtn;
      if (!btn) {
        showButtonForForm(form);
        setTimeout(function() {
          if (currentBtn) handleFill(form, currentBtn, null);
        }, 150);
      } else {
        handleFill(form, btn, null);
      }
      sendResponse({ ok: true });
    }
  });

const observer = new MutationObserver(function(mutations) {
    mutations.forEach(function(m) {
      m.addedNodes.forEach(function(node) {
        if (node.nodeType === 1) {
          if (node.tagName === 'FORM') attachToForm(node);
          if (node.querySelectorAll) {
            node.querySelectorAll('form').forEach(attachToForm);
          }
        }
      });
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();


















