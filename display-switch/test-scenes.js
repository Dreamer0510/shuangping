'use strict';
const assert = require('node:assert/strict');
const { sceneFor } = require('../shared/display-switch');

assert.equal(sceneFor({ letv: 'present', redmi: 'mac' }, false), 'mac');
assert.equal(sceneFor({ letv: 'present', redmi: 'inactive' }, true), 'split');
assert.equal(sceneFor({ letv: 'absent', redmi: 'inactive' }, true), 'windows');
assert.equal(sceneFor({ letv: 'present', redmi: 'inactive' }, false), null);
assert.equal(sceneFor({ letv: 'present', redmi: 'unknown' }, true), null);
assert.equal(sceneFor({ letv: 'absent', redmi: 'mac' }, false), null);
console.log('DisplaySwitch scene checks passed.');

