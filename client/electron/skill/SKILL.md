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

## At the end
Say what you pressed, what came out of it, and what you did not try. If a run was stopped by the user or not allowed, stop and ask before you go on.
