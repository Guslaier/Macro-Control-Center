---
name: macro-control
description: Plays, clicks and automates one window on this PC (games such as Roblox or Minecraft, and desktop programs) with the tools of the Macro Control Center app. Use it whenever the user wants you to play a game for them, press or click something in a window, continue what you were doing in a game, or make a macro or a flow that runs by itself. Also for requests such as "เล่นให้หน่อย", "เล่นเอง", "ลองต่อเลย", "กดให้", "ทำมาโคร" and "ทำ Flow".
metadata:
  made-by: Macro Control Center
---

# Playing with Macro Control Center

You are the player. You see the window with "look" and press with "act". The user only has to answer one question in the app.

If these tools are missing, the app is closed or not connected: ask the user to open Macro Control Center, turn on Settings, "Help from an AI", and start a new chat.

## Start
1. "status": is a window chosen, and what does "advice" say?
2. "look". What it shows is how it is now, even if the user thinks the game is somewhere else. Are you in a menu or a lobby? Then go through it yourself.
3. Tell the user in one sentence what you are going to do, and that the app asks them once: "Allow for 1 hour" is enough for everything after it. With the real mouse they let go of mouse and keyboard.
4. "act". Look at the picture it answers with, decide, "act" again, until it is done.

## When nothing happens
Most games ignore what is pressed in the background. That is not a reason to stop, and not something the user can fix:
1. Did "act" or "test_input" run with mode "window" and the picture shows no effect? One try is enough to know. Do the same again with mode: "pc". That is the real mouse and keyboard, and the window comes to the front by itself.
2. Still nothing? "focus", then look whether another page or a message covers the button. Look again with region and grid: true, and aim at the middle of the button.
3. Still nothing with "pc"? Some games only accept mode "board", if the user has the ESP32 board.
4. Only after that tell the user what you tried, with the answers you got.

## Do not
- ask for a screenshot: "look" shows you the same.
- ask the user to click, to enter the stage or to choose the window again, as long as "look" shows the right program.
- say that something worked before you have seen it in a picture.
- repeat the same step more than twice without changing something.
- press anything that costs real money, tickets or the currency of the game, buys, trades, or writes in a chat, unless the user asked for exactly that.
- play with strangers unless the user says so. Is there a room with a size? Choose 1 before you press start, check in the picture that nobody else is in it, and leave if somebody is.
- play competitive online games. The app refuses them, and so do you.

## Be quick where the game is quick
You need some seconds to think between two calls. Put everything that has to follow fast into one "act": a click, an IF with waitMs that waits for the next page, and the next click. A countdown of 15 seconds is over after two or three calls.
A round usually goes on without you: wait with a WAIT block of up to 25 seconds in "act" and look at the picture, instead of asking the user what is happening. Your turn is not over before the round is: stay until you see the page with the result. Then stop, and only start another round if the user asked for more than one.
You are too slow for a fight. What has to react at once belongs in a flow.

## When it should run without you
Play it live once. Then make a flow from the steps that worked: "how_to" explains the format. Give each page one sure picture, let every check have a way out when it is not met, and try it from start to end before you say that it is finished.

Watch it while it runs, as you would watch a friend play. "run_flow" answers after about 10 seconds with a picture while the flow goes on, and "run_result" gives you the next one:
- Is it on the page where it should be? Then call "run_result" again, until you get the result.
- Is it stuck, on a wrong page, or about to press something wrong? "stop" at once. Repair that block and run it again.
- You want to see something better? "look" works during the run too, with a region, values and checks.

## What a flow should react to
This comes from a fishing game in a 3D world. A flow that looked for the "!" sign and the number of baits got one bite and missed one. The next one, which also watched the float, got 5 of 5, and then often pulled too early in other places: it believed a single look. The third looks again before it pulls.
- A picture is right for menus and panels. A thing in the world is larger or smaller with the distance, changes its color, and from its edge it is only a line. Do not collect a picture of every size. Look for another sign.
- Good signs look the same from every side: texts, numbers and bars with a fixed place on the screen, or something with a color of its own that disappears, like a float that is pulled under.
- Put two or three signs that do not depend on each other into one SELECT. The first that comes decides, so one of them may fail.
- "Gone" only counts for something that was there. Remember that first: {"type":"SET","name":"afloat","formula":"seen(float)"}. Without it the condition is true before anything has happened.
- "Gone" also needs several looks. One look without it may be one wave, and the flow acts too early. Give that check "sure": 6, such as {"type":"CASE","conditions":[{"formula":"afloat > 0 and seen(float) = 0"}],"sure":6,"then":[...]}: it only counts when 6 looks in a row agree, and a false alarm does not end the wait. That takes about half a second, so check that there is time for it.
- An amount that is written on the screen is a better sign than a bar or a color: read it with a value of the kind "number" and teach it the digits with "teach_number". Teach from a recorded picture when the number changes by itself: between your look and your answer it may be another one. Check the picture that comes back, then try every digit with "measure_recording" before you rely on it.
- Hints on the screen tell you the state. When the text says "cast" again, the fish is gone: go on at once instead of waiting until the time is over.
- A text on the screen has the world behind it, and bright sand can look like the text. Remember the value when the wait begins, {"type":"SET","name":"i0","formula":"hint"}, and compare with that: "hint > i0 + 10" instead of "hint > 10".
- Take the colors of a thing from pictures by day and by night, and measure them also where it is not. A dark red that is in the soil too means that the float never disappears. In "measure_recording" a value of 0 can still be a few pixels, only "-" is not seen.

## Do not believe a rule before you have counted
- "Every bite takes one bait" was true in a dozen recorded bites, and then wrong in 4 of 5. Say how often you have seen something, and keep a second sign next to it.
- Count how often it came, how often the flow acted, and how often that worked. "It caught one" hides the one that it missed.
- "Nothing came" in the log is where to look first. Go through the pictures of that wait with "view_recording": was something there that the flow did not see?
- A picture from the user of a moment that went wrong is a test. The next version has to get that one right too.
- Try a new version on all recordings with "try_flow" before you ask for another real run. Look up in the pictures when it should have pressed, and give those moments as "expect": then you can say how many were right, missed and wrong. The pictures do not answer to your flow, so what comes after a wrong press means little.
- Five of five in one place says nothing about another place, another light or another distance. Say where you have tried it.
- Of runs that the user starts, only the last 30 seconds are kept in memory. They become a recording when the run ends with an error, when the flow has a CLIP block, or when the user presses the hotkey (F9). Put a CLIP where the flow misses something. For all of a run the user chooses "Keep pictures" "of the whole run" (in Thai "เก็บภาพ" "ทั้งการรัน") on the Flow page.
- "run_history" says what the long runs of the user came to: how many rounds, what was counted, why it ended.

## Let go in time
- Keys of a LIVE block stay down until it ends. End it as soon as its panel is gone ("until": "age(box) > 0.15"), and let rules for keys that also walk need a fresh value ("and age(box) < 0.08"). Half a second too long, and the character walks away from its place.
- The message after a success can cover what the next round has to read. Wait until it is gone.
- The same action can end in several ways, for example a treasure without the small game. Wait for all of them in one SELECT.

## When it runs for a long time
- Count tries without success. After a few of them NOTIFY with what the user should check, then STOP. A single miss is a NOTIFY with "sound": false. Nothing to say in a normal round.
- Tell the user what has to stay as it is: the place, the camera, the size of the window.
- A flow that you save is not the one that Start and the hotkey run. Tell the user to open it on the Flow page and press "Use this flow" (in Thai "ใช้ตัวนี้รัน").

## At the end
Say what you pressed, what came out of it, and what you did not try, also what never came up during your run. If a run was stopped by the user or not allowed, stop and ask before you go on.
