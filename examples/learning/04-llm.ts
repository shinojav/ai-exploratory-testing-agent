const res = await fetch('http://localhost:11434/api/chat', {
  method: 'POST',
  body: JSON.stringify({
    model: 'qwen2.5:7b',
    stream: false,
    format: 'json',
    messages: [
      { role: 'system', content: 'You are a QA tester. Reply ONLY with JSON: {"action":"click|fill|done","target":number,"value":string,"reason":string}' },
      { role: 'user', content: 'Page elements:\n0 button "Add"\n1 textbox "Name"\n2 link "Help"\nGoal: test the form.' },
    ],
  }),
});
const data = await res.json();
console.log(JSON.parse(data.message.content));