// What the AI is told: the tools it has, how to play, and how flows are built. The tools run in src/services/aiTools.js.
const fs = require('fs');
const path = require('path');

// The same text as the skill, for AI programs that do not know skills
const SKILL = fs.readFileSync(path.join(__dirname, 'skill', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const PLAYBOOK = SKILL.replace(/^---\n[\s\S]*?\n---\n+/, '').trim();

const INSTRUCTIONS = `Macro Control Center plays macros and flows: programs that look at one window, decide, and press keys or click. Call "how_to" first, it explains how to play, and the format of flows. You only ever see the window that the user chose for you. Nothing is pressed until the user allows that run in the app.
You play it yourself: "look", "act", look at the picture that comes back, "act" again. Do not ask the user for screenshots or to click for you. When the picture shows no effect after a run with mode "window", the game ignores the background: do the same again with mode "pc", the real mouse and keyboard.`;

const GUIDE = `${PLAYBOOK}

# How to build something that plays by itself

## The way that works
1. "status": which window you may see, and whether it is there. "health": whether it can be looked at while it is covered, and how fast.
2. "look" with grid: true. Zoom in with region before you decide on any position. Do not guess positions from a small picture.
3. Find out whether the game accepts keys: "test_input". Some games only accept the board or this PC, not the background: ask for it with "mode". To find out which key does something, save a flow that presses several one after another with a WAIT between them: the recording shows after which one the picture changed.
4. Ask the user to play the thing once while a flow of yours records it (a flow with only WAIT blocks, run with run_flow and dry: true). Then you have real pictures of every moment: "view_recording", "recording_data".
5. Decide what to read: bars, positions, pictures. Get colors from "colors", never from your impression. Try them on the recording with "measure_recording" until they are right in nearly all pictures, and wrong in none.
6. You do not know the screens yet? Play live first: "look", "act", and the picture that "act" answers with shows where you are. You need some seconds to think between two calls, so whatever has to be quicker goes into one call, for example a click, an IF that waits for the next page, and the next click. Then build the flow from the steps that worked.
7. Build the smallest flow that does one step, "save_flow", "run_flow" with dry: true, then a real run of 20 to 60 seconds. Look at the recording of every run. Change one thing at a time and compare with the run before. After every change "try_flow" first: it runs the whole flow on a recording and counts what it got right, without the game.
8. For live control, tune the numbers on a recording with "sweep" and "simulate" before you ask for another run.
Say what you measured, not what you hope. The user has to allow every real run, or allows them all for an hour, so make each one worth it. A button that grows or lights up under the mouse looks different at the moment of the click: give its condition a second picture of how it looks then, or cut only the part that stays the same. Set "min" of a picture in the middle between what the right place and what wrong places score, usually 0.8 to 0.88, never just below 1: the same button often scores 5 to 10 percent less the next time it is drawn. One sure sign is better than four that all have to be met. A run goes on while you watch it: "run_flow" answers after about 10 seconds with a picture of right now, where the flow is, and its last lines. "run_result" answers with the next picture, or with the result when it is over. Look at each one. If the flow is on the wrong page, stuck or about to press something wrong, "stop" at once, repair it and run it again, instead of waiting for the end. "look" works during a run too, with values and checks, to see why a check is not met. Works without seeing pictures too: "look" with values and checks, "colors" and "measure_recording" answer in numbers.

## Positions
Everything is a fraction of the window: x 0 is left, 1 is right, y 0 is top, 1 is bottom. An area is {"x","y","w","h"}.
An area can belong to a picture that never changes, such as the title of a panel. Then it moves and grows with it, in any window size: {"x","y","w","h","on":{"id","dpi","w","h","winW","winH"}}. "on" is what make_picture answered, and x, y, w, h are then in pixels of that window, counted from the top left corner of that picture (x and y can be negative). Use this whenever a panel can move or the window can change its size.

## A flow
{"name", "mode", "loopMode": "once"|"count"|"infinite", "targetLoops", "maxMinutes", "sensors": [...], "blocks": [...], "functions": [{"name","blocks":[...]}]}
mode: "" as in Settings, "board" an ESP32 that is a real keyboard and mouse, "pc" Windows presses them, "window" in the background, "mumu" the MuMu Android player. The user can change it for each run. Leave out every field whose default is fine. Ids are made for you.

## Values ("sensors"): numbers that are read from the screen, from 0 to 100 except "number"
{"name": "bar", "kind": "bar", "area", "dir": "right", "colors": [[r,g,b], ...], "tolerance": 40}
- kind "bar": how far a colored bar reaches. dir is where it grows to: right, left, up, down.
- kind "spot": the middle of something in a color, along the area. dir "up": 0 is the bottom.
- kind "share": how much of the area has the color.
- kind "number": digits that are written there, such as ammo or money: {"name":"bait","kind":"number","area","colors":[[252,252,252]],"tolerance":50}. Any number: "1,250" is 1250, "1.5K" is 1500, "1:05" is 65. The area goes around the digits only, with a little room for more of them. It has to learn each digit once: "teach_number". A digit it does not know gives no number at all, never a wrong one. Until the number was read for the first time, no check with it is true.
- kind "picture": where a picture is in the area. Needs "looks": [picture from make_picture], "min": 0.8.
- kind "copy": where a small copy of something is that the game shows large in another place ("from": area) and that changes every time. "size" in percent, 0 finds out by itself.
A value that is not seen keeps its last number, only "share" is 0 then. seen(bar) is 1 or 0, age(bar) is the seconds since it was seen.
Names are letters and digits. Colors count when red, green and blue are each within the tolerance.

## Formulas
Numbers, names, + - * / % ^, < <= > >= = !=, and, or, not, ( ), min max abs round floor ceil random(a,b) clamp(v,low,high) if(test,a,b). Always there: time (seconds since the start), rounds. Values that SET has not calculated yet are 0.
In LIVE blocks also: speed(bar) per second, ahead(bar, 0.2) where it will be in 0.2 s, eta(bar, 90) seconds until it gets to 90.

## Blocks
- {"type":"IF","conditions":[...],"match":"all"|"any","waitMs":0,"area":null,"then":[...],"else":[...]}. With waitMs it waits that long for it. "else" is then for when the time is over. "sure": 5 (1 to 20, also for a CASE and a REPEAT with "until"): it only counts when that many looks in a row agree, about 60 ms apart. Use it for everything that flickers or is "gone" for a moment.
  A condition is {"formula":"bar < 30"} or a picture: {"looks":[picture from make_picture],"min":0.9,"not":false,"color":false}. Pictures are found anywhere in the window, or in "area", also when the window has another size than it had when the picture was made.
- {"type":"SELECT","waitMs":10000,"cases":[{"type":"CASE","conditions":[...],"then":[...]}],"else":[...]}: the first one that is there decides.
- {"type":"SET","name":"count","formula":"count + 1"}
- {"type":"REPEAT","forever":true,"count":5,"maxMs":0,"body":[...]}, {"type":"BREAK","levels":1}, {"type":"STOP"}
  {"type":"REPEAT","until":true,"conditions":[...],"sure":1,"maxMs":30000,"body":[...]}: asks after each round, and ends when it is met.
- {"type":"NEXT","levels":1}: leaves out the rest of this round of the loop around it. Outside of a loop: of the whole flow.
- {"type":"CALL","functionId":"name of the function"}: does the blocks of a function and goes on. For steps that are needed in more than one place. BREAK inside of a function that is not in a loop of its own leaves the function.
- {"type":"CLIP","text":"missed at {count}"}: saves the last 30 seconds as pictures, to see later what went wrong. Put it where the flow missed something.
- Any block with "off": true is left out, as if it was not there. Good for trying without it.
- {"type":"NOTIFY","text":"No bite, {count} fish so far","sound":true}: tells the user, who may be looking at another window. A name or formula in { } becomes its value. Put it where the user is needed, for example before STOP, not into every round.
- {"type":"CLICK","action":"CLICK"|"DOWN"|"UP","button":"left"|"right"|"middle","double":false,"place":{"kind":"found"|"point"|"here","point":{"x","y"},"dx":0,"dy":0}}. "found" is the picture of the check before it, "here" is where the mouse is, which is right for games that hold the mouse.
  In the log of a run, clicks are given in pixels of the screen, not in fractions.
- {"type":"MOVE","place"}, {"type":"DRAG","place","to":{"kind":"by","dx","dy"}}, {"type":"SCROLL","amount":-3}
- {"type":"KEY","action":"TAP"|"DOWN"|"UP","key":"A","duration":60} for keys of the keyboard only, the mouse has CLICK, {"type":"WAIT","ms":500,"jitter":50}, {"type":"MACRO","macroId","loops":1}
- {"type":"LIVE","maxMs":60000,"until":"age(box) > 0.5","sure":5,"rules":[...],"else":[...]}: looks up to 60 times a second and holds or lets go of keys. It never moves the mouse. "until" ends it, "else" is for when the time is over. Rules:
  {"kind":"follow","key":"MOUSE_RIGHT","value":"box","target":"fish","up":true,"lead":150,"targetLead":80,"shift":0,"dead":1.2}: keeps value at target. up: holding makes the value larger. lead: how many ms it looks ahead, more brakes earlier. dead: the zone where nothing changes.
  {"kind":"when","key":"A","on":"bar > 12 and bar > other","off":"","sure":2}: held while "on" is true, or until "off" is true if there is one.
  {"kind":"release","key":"MOUSE_RIGHT","value":"bar","level":100,"late":0}: holds from the start, and lets go at the moment the value gets to the level. LIVE ends as soon as all rules of this kind have let go.
  Keys: letters, digits, SPACE, ENTER, SHIFT, CTRL, arrows such as ARROWUP, F1…, MOUSE_LEFT, MOUSE_RIGHT, MOUSE_MIDDLE.

## A macro
{"name","loopMode","targetLoops","steps":[{"action":"TAP"|"DOWN"|"UP"|"DELAY"|"SCROLL"|"MOVE","key":"A","duration":60,"jitter":0}]}: keys with fixed times, without looking.

## Rules
Flows are for desktop programs and single-player games or servers that allow it. They do not run in competitive online games, and live control is not for aiming. Nothing of the user is ever deleted or overwritten by you: a flow of theirs becomes a copy when you save it.`;

const region = { type: 'object', description: 'Part of the window in fractions: {x, y, w, h}. Left out: all of it.', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, required: ['x', 'y', 'w', 'h'] };
const id = (what) => ({ type: 'string', description: `Id of the ${what}` });
// The programs of some companies refuse an object or a list that does not say what is in it. Only the
// outline is given here, how_to explains the rest, and what is not listed is taken too.
const text = { type: 'string' };
const number = { type: 'number' };
const listOf = (items, description) => ({ type: 'array', items, ...(description ? { description } : {}) });
const shape = (description, properties) => ({ type: 'object', description, properties });
const area = shape('{x, y, w, h} in fractions. With "on" (what make_picture answered) in pixels from the corner of that picture.', { x: number, y: number, w: number, h: number, on: shape('A picture from make_picture', { id: text, dpi: number, w: number, h: number, winW: number, winH: number }) });
const look = shape('A picture from make_picture', { id: text, dpi: number, w: number, h: number, winW: number, winH: number });
const condition = shape('{"formula"} or {"looks","min"}', { formula: text, looks: listOf(look), min: number, not: { type: 'boolean' }, color: { type: 'boolean' } });
const value = shape('A value as in "sensors", see how_to', {
  name: text, kind: { type: 'string', enum: ['bar', 'spot', 'share', 'number', 'picture', 'copy'] }, area, dir: { type: 'string', enum: ['right', 'left', 'up', 'down'] },
  colors: listOf(listOf(number), '[[r, g, b], ...]'), tolerance: number, looks: listOf(look), min: number, from: area, size: number
});
const block = shape('A block, see how_to. Its other fields depend on the type.', {
  type: { type: 'string', enum: ['IF', 'SELECT', 'SET', 'REPEAT', 'BREAK', 'NEXT', 'CALL', 'STOP', 'CLIP', 'NOTIFY', 'CLICK', 'MOVE', 'DRAG', 'SCROLL', 'KEY', 'WAIT', 'MACRO', 'LIVE'] }
});
const rule = shape('A "follow" rule: {"kind":"follow","key","value","target","up","lead","targetLead","shift","dead"}', { kind: text, key: text, value: text, target: text, up: { type: 'boolean' }, lead: number, targetLead: number, shift: number, dead: number });
const step = shape('A step', { action: { type: 'string', enum: ['TAP', 'DOWN', 'UP', 'DELAY', 'SCROLL', 'MOVE'] }, key: text, duration: number, jitter: number });
const mode = { type: 'string', enum: ['window', 'pc', 'board'], description: 'What should press: "window" in the background, "pc" the real mouse and keyboard of this PC (the window comes to the front), "board" the ESP32. Left out: as in Settings. Ask for "pc" when the background has no effect. The user sees it in the question and has the last word.' };
const wait = { type: 'integer', description: 'Seconds until you get a picture if it is still running, 1 to 45. Default 10. Shorter when something can go wrong soon.' };
const numbers = (names) => Object.fromEntries(names.map((name) => [name, listOf(number)]));
const values = listOf(value, 'Values as in "sensors" of a flow (see how_to), to try them out without saving');
const checks = listOf(shape('A check as in an IF block', { conditions: listOf(condition), match: { type: 'string', enum: ['all', 'any'] }, area }), 'Picture checks: [{conditions, match, area}] as in an IF block');
const tool = (name, description, properties = {}, required = [], isReadOnly = true) => ({
  name, description, inputSchema: { type: 'object', properties, required }, annotations: { readOnlyHint: isReadOnly, destructiveHint: false, openWorldHint: false }
});

const TOOLS = [
  tool('how_to', 'Read this first: how flows, values, formulas and live control are written, and the way of working that gives results.'),
  tool('status', 'Which window you may see, whether it is there, what presses the keys, and whether something is running.'),
  tool('look', 'A picture of the window as it is now, also while it is covered or while a flow of yours runs. With values or checks it also answers what they read.', { region, width: { type: 'integer', description: 'Width of the picture in pixels, 200 to 1600. Default 1000.' }, grid: { type: 'boolean', description: 'Draws lines with the fractions of the window on it' }, values, checks }),
  tool('health', 'Looks at the window for 2 seconds: how many pictures a second, whether they change, whether they are black.'),
  tool('colors', 'Exact colors: at points, and the most common ones in a region. Of the window now, or of a recorded picture.', { points: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] } }, region, recording: id('recording'), ms: { type: 'integer', description: 'Which picture of the recording' } }),
  tool('teach_number', 'For values of the kind "number": says what is written at the value right now, or was in a recorded picture, so that it learns what the digits look like. Read it from an enlarged picture first, never guess. A number that changes by itself is taught from a recorded picture ("recording" and "ms"), because it can be another one by the time you answer. Answers with the picture that it learned from: check it. What is learned is kept under the name of the value. Once for every digit, and again when a digit is not known in other light.', { value, says: { type: 'string', description: 'Exactly what is written there, such as "298"' }, recording: id('recording, or left out for right now'), ms: { type: 'integer', description: 'The picture of the recording' } }, ['value', 'says']),
  tool('make_picture', 'Keeps a part of the window (or of a recorded picture) for finding it again. Answers {id, dpi, w, h, winW, winH} for "looks" or "on". Choose something with edges or text that always looks the same, as small as possible, without changing background.', { region, recording: id('recording'), ms: { type: 'integer', description: 'Which picture of the recording' } }, ['region'], false),
  tool('list_flows', 'The flows for this window, and the macros.'),
  tool('get_flow', 'One flow with all of its blocks.', { id: id('flow') }, ['id']),
  tool('save_flow', 'Saves a flow. With the id of a flow that you made and that the user has not changed since, it is replaced. Any other id makes a copy. Answers the id and everything that is still wrong with it.', { flow: shape('The whole flow, see how_to', { id: id('flow'), name: text, mode: { type: 'string', description: 'board, pc, window, mumu, or left out for the one of Settings' }, loopMode: { type: 'string', enum: ['once', 'count', 'infinite'] }, targetLoops: number, maxMinutes: number, sensors: listOf(value), blocks: listOf(block), functions: listOf(shape('Blocks with a name, for CALL', { id: id('function'), name: text, blocks: listOf(block) })) }) }, ['flow'], false),
  tool('get_macro', 'One macro with all of its steps.', { id: id('macro') }, ['id']),
  tool('save_macro', 'Saves a macro. The same rule as for flows: only your own are replaced. It is not loaded onto the board.', { macro: shape('{name, loopMode, targetLoops, steps}', { id: id('macro'), name: text, loopMode: { type: 'string', enum: ['once', 'count', 'infinite'] }, targetLoops: number, steps: listOf(step) }) }, ['macro'], false),
  tool('run_flow', 'Runs a saved flow for at most 60 seconds and records it. The user is asked first and can choose what presses the keys, unless they allowed all runs for an hour. With dry: true nothing is pressed and nobody is asked. You watch it meanwhile: when it takes longer than "wait", this answers with a picture of right now while the run goes on. Then run_result for the next picture, look for a closer one, or stop when it goes wrong. At the end you get what it did, the last values, and the id of the recording.', { id: id('flow'), seconds: { type: 'integer', description: '5 to 60. Default 30.' }, wait, dry: { type: 'boolean' }, mode, why: { type: 'string', description: 'What you want to find out, for the user. One short sentence in their language.' } }, ['id'], false),
  tool('test_input', 'Does the window react to a key or a click? Asks the user first. Answers how much changed by itself and after the input, with a picture of before and after.', { key: { type: 'string', description: 'A key such as "E" or "MOUSE_RIGHT"' }, hold: { type: 'integer', description: 'How long in ms, 30 to 5000. Default 100.' }, point: { type: 'object', description: 'Where to click, in fractions. Without it the mouse stays where it is.', properties: { x: { type: 'number' }, y: { type: 'number' } } }, mode, why: { type: 'string' } }, ['key'], false),
  tool('focus', 'Brings the window to the front, also when it is minimized. Presses nothing. Not needed before a run with mode "pc" or "board", that does it by itself.', {}, [], false),
  tool('act', 'Live: does a few steps right now, without saving a flow, and answers with a picture of how it looks afterwards. For playing step by step: look, act, see, act. Steps are blocks as in a flow, so an IF can wait for the next page before the next click. Asks the user as run_flow does. No effect in the picture? Then again with another mode.', { steps: listOf(block, 'Blocks as in "blocks" of a flow, see how_to'), mode, values, seconds: { type: 'integer', description: 'At most this long, 2 to 30. Default 10.' }, why: { type: 'string', description: 'What you are doing, for the user. One short sentence in their language.' }, region, width: { type: 'integer', description: 'Width of the picture, 200 to 1600. Default 1000.' } }, ['steps'], false),
  tool('run_result', 'The next look at a run that goes on: a picture of right now, where the flow is, and how many seconds are left. When it is over, its result.', { wait, region, width: { type: 'integer', description: 'Width of the picture, 200 to 1600. Default 1000.' } }),
  tool('stop', 'Ends your test run at once, lets go of everything, and answers with its result.', {}, [], false),
  tool('list_recordings', 'Recorded runs in this window, newest first.'),
  tool('view_recording', 'Pictures of a recording on one sheet, each with its time.', { id: id('recording'), from: { type: 'integer', description: 'ms' }, to: { type: 'integer', description: 'ms' }, count: { type: 'integer', description: '1 to 24. Default 12.' }, region, width: { type: 'integer', description: 'Width of each picture. Default 320.' } }, ['id']),
  tool('recording_data', 'What was read, held and done during a recording. "seen" is in percent of the looks. "held" is what LIVE blocks held, single key presses and clicks are in "events".', { id: id('recording'), names: { type: 'array', items: { type: 'string' } }, from: { type: 'integer' }, to: { type: 'integer' }, points: { type: 'integer', description: 'At most this many moments. Default 120.' } }, ['id']),
  tool('measure_recording', 'Reads values and checks from the pictures of a recording. This is how to find the right colors, areas and tolerances without another run. Compare a change by asking twice.', { id: id('recording'), values, checks, from: { type: 'integer' }, to: { type: 'integer' }, count: { type: 'integer', description: 'At most this many pictures, spread out. Default 40, at most 120.' } }, ['id']),
  tool('sweep', 'Tries one value with several settings on a recording and says for each how often it was seen and how much it jumps.', { id: id('recording'), value, vary: shape('Field -> list of settings, for example {"tolerance":[20,40,60],"size":[40,43,50]}. At most 24 combinations.', numbers(['tolerance', 'size', 'min'])), from: { type: 'integer' }, to: { type: 'integer' } }, ['id', 'value', 'vary']),
  tool('try_flow', 'Tries a whole flow on the pictures of a recording: what it would have pressed and when, its log and its values. No game and no question to the user are needed, and the flow does not have to be saved. Use it after every change, before you ask for a real run. With "expect" it counts how many moments were right, missed or wrong.', { recording: id('recording'), id: id('flow, or "flow" instead'), flow: shape('A whole flow as for save_flow, without saving it', { sensors: listOf(value), blocks: listOf(block), functions: listOf(shape('Blocks with a name, for CALL', { name: text, blocks: listOf(block) })) }), from: { type: 'integer', description: 'ms' }, to: { type: 'integer', description: 'ms' }, expect: listOf(number, 'When it should have pressed, in ms: look for these moments with view_recording'), within: { type: 'integer', description: 'How many ms next to that still count as right. Default 700.' }, key: { type: 'string', description: 'Only count this key for "expect", for example "MOUSE_RIGHT". Left out: everything it presses.' } }, ['recording']),
  tool('run_history', 'What earlier runs of the flows in this window came to: how long, what they counted (values such as count = count + 1), why they ended. Also the long runs that the user started, which are not recorded.', { id: id('flow, or left out for all of them') }),
  tool('simulate', 'Learns from a recording of live control how the value moves while the key is held and while it is not, and then plays that again with other numbers for a "follow" rule. Answers how much of the time each one would have been on target. Needs a recording of a run with that rule.', { id: id('recording'), rule, vary: shape('For example {"lead":[100,150,200],"shift":[-2,0,2],"dead":[1,2]}. Left out: a wide search.', numbers(['lead', 'targetLead', 'shift', 'dead'])), within: { type: 'number', description: 'How far from the target still counts as on target. Default 8.' } }, ['id', 'rule'])
];

module.exports = { GUIDE, INSTRUCTIONS, SKILL, TOOLS };
