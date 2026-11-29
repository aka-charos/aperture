import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseMentionsModel, mentionsRoleLabel } from './mentionsWriterRules.js'

const own = { model: 'deepseek/deepseek-v4.1-flash', reasoningEffort: ' None ' }
const textGeneration = { model: 'prose-model', reasoningEffort: 'max' }

test('the Analysis links role reads with its own model and its own effort', () => {
  const choice = chooseMentionsModel(own, textGeneration)
  assert.equal(choice?.role, 'analysisLinks')
  assert.equal(choice?.config, own)
  assert.equal(choice?.configuredEffort, 'none')
})

test('a borrowed Text Generation model never brings its own effort', () => {
  // Its effort is chosen for explanations; `max` here would bill a long
  // scratchpad on every analysis of every install that never set the role.
  const choice = chooseMentionsModel(null, textGeneration)
  assert.equal(choice?.role, 'textGeneration')
  assert.equal(choice?.config, textGeneration)
  assert.equal(choice?.configuredEffort, undefined)
})

test('a config saved before the role existed reads as unset', () => {
  assert.equal(chooseMentionsModel(undefined, textGeneration)?.role, 'textGeneration')
})

test('neither role set means no model', () => {
  assert.equal(chooseMentionsModel(null, null), null)
})

test('the failure message names the role the job used', () => {
  assert.match(mentionsRoleLabel('analysisLinks'), /Analysis links/)
  assert.match(mentionsRoleLabel('textGeneration'), /Text Generation.*Analysis links is unset/)
})
