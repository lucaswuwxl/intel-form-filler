'use strict';

document.getElementById('importBtn').addEventListener('click', function() {
  var mapping = {
    name: 'name',
    email: 'email',
    phone: 'tel',
    company: 'organization',
    position: 'organization-title',
    address: 'street-address',
    city: 'address-level2',
    province: 'address-level1',
    zip: 'postal-code',
    country: 'country-name',
  };

  var profile = {};
  Object.keys(mapping).forEach(function(key) {
    var el = document.getElementById(mapping[key]);
    if (el && el.value.trim()) {
      profile[key] = el.value.trim();
    }
  });

  var count = Object.keys(profile).length;
  if (count === 0) {
    var msg = document.getElementById('msg');
    msg.textContent = '请先在输入框中填入数据';
    msg.className = 'msg error';
    return;
  }

  chrome.storage.sync.get(['profile'], function(data) {
    var existing = data.profile || {};
    Object.keys(profile).forEach(function(k) {
      existing[k] = profile[k];
    });
    chrome.storage.sync.set({ profile: existing }, function() {
      var msg = document.getElementById('msg');
      msg.textContent = '已导入 ' + count + ' 个字段到个人信息档案';
      msg.className = 'msg success';
    });
  });
});