package mailbox

import (
	"encoding/json"
	"testing"
)

func TestAuditorMailSettlement(t *testing.T) {
	s, _ := testBox(t)
	parent := workLetter(t, s, "audit-parent", "dispatch", "sender", "coordinator", "")
	workLetter(t, s, "audit-left", "left", "coordinator", "left-chat", parent.ID)
	workLetter(t, s, "audit-right", "right", "coordinator", "right-chat", parent.ID)
	completeWork(t, s, "dispatch", "assigned")
	count := func() int {
		rows, err := s.Store.query("KIND_='reply' AND PARENT_MAIL_ID_=?", parent.ID)
		if err != nil {
			t.Fatal(err)
		}
		return len(rows)
	}
	before := count()
	completeWork(t, s, "right", "right answer")
	consumeReply(t, s, "audit-right", "collect-right")
	completeWork(t, s, "collect-right", "partial")
	partial := count()
	completeWork(t, s, "left", "left answer")
	consumeReply(t, s, "audit-left", "collect-left")
	completeWork(t, s, "collect-left", "both answers")
	completeWork(t, s, "collect-left", "duplicate")
	complete := count()
	p, err := s.Store.Get(parent.ID)
	if err != nil {
		t.Fatal(err)
	}
	reply, err := s.Store.Get(p.AnsweredBy)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(map[string]any{"parentMailId": p.ID, "afterDispatch": before, "afterOneChild": partial, "afterDuplicateCompletion": complete, "finalReplyId": reply.ID, "receivingChat": reply.ToChatID, "replyRun": reply.ReplyOfRun})
	t.Logf("AUDIT %s", b)
	if before != 0 || partial != 0 || complete != 1 || reply.ToChatID != parent.FromChatID || reply.ParentID != p.ID || reply.Message != "both answers" {
		t.Fatal("parent reply reconciliation failed")
	}
}
