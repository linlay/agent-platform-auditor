import {test,expect} from 'vitest';
import {auditorSelections,loadCases,selectCases} from '../src/cases.js';
test('audit profiles resolve real cases and deduplicate overlaps',async()=>{
 const all=await loadCases();
 for(const [name,ids] of Object.entries(auditorSelections)) expect(selectCases(all,name).map(c=>c.id).sort()).toEqual([...ids].sort());
 const ids=selectCases(all,'audit-run,audit-storage,C11').map(c=>c.id);
 expect(ids.filter(id=>id==='C11')).toHaveLength(1);
 expect(()=>selectCases(all,'audit-unknown')).toThrow();
});
