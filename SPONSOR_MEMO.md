# Sponsor Memo: Serv

**From:** D (`@dav-ro-11`) · [Live app](https://dmr605-serv.onrender.com) · [Product Page](https://building-with-ai-f26.github.io/dmr605-Serv/)

## My call: continue, narrowly, for one 90-day owner trial

The software isn't the risky part anymore. What Serv rests on, that a small landlord will let us pick the pro and the price, has never been tested. As of Dec 7, no real owner has tapped Approve. Real usage is 9 visitors and 14 reports (PostHog, Nov 24 to Dec 2). Two outside testers each sent a dripping-sink report in about a minute, but neither reached an owner card. Serv asked a question with nowhere to answer it (fixed since). I'm not asking to build more. I want 90 days to put Serv in front of 10 Queens owners and get a yes or no.

Pausing doesn't fit, because the AI already does this job well enough: it only reads the tenant's message, and code sets the price and picks the pro. Killing has a real case. "Serv" is a registered trademark for contractor software, and I've spent about 17 hours over six weeks, mostly directing an agent. So the trial runs under Sully, my company, and the repair flow moves into Sully's platform. **Kill line, set now:** if fewer than 3 of 10 owners approve a real job without asking to pick the pro, I stop.

## What I realistically need

The "AI" is one model call per report (two if Serv asks the tenant a question). Most of what I need isn't intelligence:

1. **A paid model.** The free OpenRouter model I ran live was too unsure to match prices, so reports fell back to me. Claude Opus gave a sensible answer on all 7 real test messages, but that's a smoke test, not an eval. In week 1 I'll run a 10-case eval on Opus 5.5 and Sonnet 5.5, and I'll only switch to Sonnet if it matches.
2. **A real text line** and **a server that doesn't sleep** (today the first visit takes 10 to 15 seconds).
3. **People:** 10 owners, plus 3 to 5 licensed pros who'll work at a set price. That's the hard part, and no model helps with it.

## Costs for 3 months

**Fixed, about $105:** Claude Pro for my coding agent ($60), an always-on Render instance ($7/month, $21), a Twilio number ($1.15/month, about $3.50), $20 of hard-capped API credit. Supabase and PostHog stay on free plans. [D: add the domain and text-line registration fees.]

**Variable, about 15 cents per job:** Opus 5.5 costs $4 per million input tokens and $20 per million output. My calls measured 2 to 3.5 cents (6 cents with a photo), so a report costs 7 cents at most. Around 6 texts at about 1.25 cents each adds 8 cents. That's next to nothing against a $145 job. The costs that matter are the pro's pay out of the set price ([D: no pro rate yet]) and my time on every report the AI hands off to a person.

## Expertise and meetings

- **A licensed NYC master plumber and an electrician** to check my 20 hand-set prices and tell me which jobs legally need a licensed pro.
- **A landlord-tenant and insurance lawyer** to tell me what I'm liable for when I send someone, and whether a flat monthly plan falls under NY Insurance Law Article 79.
- **Intros:** a Queens small-landlord group to recruit owners, and a Queens plumbing supply house, where pros gather. [D: name people if you have them.]
