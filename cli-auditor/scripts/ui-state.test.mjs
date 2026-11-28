import assert from "node:assert/strict"
import { test } from "node:test"
import { active, expected, pretty } from "../src/domain.ts"

test("expected exit codes preserve zero and absent observations",()=>{
  assert.equal(expected({steps:[{checks:[{path:"process.exit",value:0}]},{checks:[{path:"process.exit",value:4}]},{}]}),"0 / 4 / —")
})
test("only active batches continue polling, and missing values stay visible",()=>{
  assert.equal(active({status:"running"}),true)
  assert.equal(active({status:"cancelling"}),true)
  assert.equal(active({status:"completed"}),false)
  assert.equal(pretty(undefined),"—")
  assert.equal(pretty(false),"false")
})
