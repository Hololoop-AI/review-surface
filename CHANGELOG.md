# Changelog

## [0.2.0](https://github.com/Hololoop-AI/review-surface/compare/review-surface-v0.1.56...review-surface-v0.2.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* GET /api/notifications and the activity event on /events/:key are gone; hosts read events.jsonl, whose envelope (and the state.json and links.jsonl fields named in AGENTS.md) is a host contract.

### Features

* a push-delivery page does not claim its agent is not listening ([6993f10](https://github.com/Hololoop-AI/review-surface/commit/6993f10363dc48c61409110b45032c329252f3cf))
* add composable annotation actions and study threads ([fb8b6b3](https://github.com/Hololoop-AI/review-surface/commit/fb8b6b3d414bfbddb6d5d1ed8097bd1f3f6ee62c))
* add host report mode, draggable note boxes, and keyboard-aware placement ([0f0169c](https://github.com/Hololoop-AI/review-surface/commit/0f0169c93fa2eca94c7864141602af33c8ea4e6d))
* **chrome:** a framing host can put its bell in the page's bar ([d509d2d](https://github.com/Hololoop-AI/review-surface/commit/d509d2d293bcc7c2d5165d2256b19d0b7ccbea44))
* **chrome:** a host app's theme.css restyles the chrome and the annotation card ([0563089](https://github.com/Hololoop-AI/review-surface/commit/056308955a0dfd760ce670f820598bd60c293ee6))
* **chrome:** a host can hide or disable menu items; note boxes sit beside their block; section links land in place on phones ([0bc24ae](https://github.com/Hololoop-AI/review-surface/commit/0bc24aefede6cc65a2de95cd1d5013c4ecef458c))
* **chrome:** a loading page shows the Hololoop ring after 300 ms instead of the checking card ([6d79fe9](https://github.com/Hololoop-AI/review-surface/commit/6d79fe9afbff373bcc74ac12c2ddec8f7ec5ddb1))
* **chrome:** add footer messenger with page chat, threads across pages, and message feed ([262610a](https://github.com/Hololoop-AI/review-surface/commit/262610ac8f6077751f76a3bbe7e2bfe30d300c80))
* **chrome:** an older page links to the newest page in its line of work ([e9e5a79](https://github.com/Hololoop-AI/review-surface/commit/e9e5a7932c6109eef5de30f42be22ec714fe8077))
* **chrome:** Cadre wordmark in the bar and the Hololoop ring mark as the favicon ([14a91b3](https://github.com/Hololoop-AI/review-surface/commit/14a91b3948720e2b05aaeab65f6f9bc2d85f53d5))
* **chrome:** desktop conversation collapse — Chat toggle in the bar hides the panel so the artifact takes full width ([cee8a6c](https://github.com/Hololoop-AI/review-surface/commit/cee8a6c8856841ff1257cb405ccfdb4bc931cdbc))
* **chrome:** draw the tab icon in the host theme's accent ([8376abe](https://github.com/Hololoop-AI/review-surface/commit/8376abe85becb020c48b2a7f8706612a13f7b1c0))
* **chrome:** draw the tab icon in the theme's accent ([53992e6](https://github.com/Hololoop-AI/review-surface/commit/53992e62758ddc3fa5623b80f9164ac04005c0ef))
* **chrome:** edit queued notes in place, mark annotated elements, and close footer panels on an outside click ([b643ab2](https://github.com/Hololoop-AI/review-surface/commit/b643ab2bd843d8816104b2302969c70fa4406247))
* **chrome:** every floating window closes on a click outside; smooth section links; in-place note editing; the bubble marker; Notifications ([2e96306](https://github.com/Hololoop-AI/review-surface/commit/2e9630654a0f3d5b4fd417e1a85f6a9e796a51dc))
* **chrome:** host-controlled menu items, note boxes beside their block, steadier section links on phones ([18e9ab4](https://github.com/Hololoop-AI/review-surface/commit/18e9ab492c57c7153929b7a8442a12f7de03b655))
* **chrome:** let a framing host put its bell in the page's bar ([0265205](https://github.com/Hololoop-AI/review-surface/commit/02652050d52e53f0475efd8008838d3947c57113))
* **chrome:** link an older page to the newest page in its line of work ([c9fefdb](https://github.com/Hololoop-AI/review-surface/commit/c9fefdb2584e9b41f2776cf91b8671e407d9032b))
* **chrome:** queued notes show on their element, the Queued window is a real panel, footer panels close on a click outside, and an annotation card with text is modal ([86f2442](https://github.com/Hololoop-AI/review-surface/commit/86f2442857df33dc693e567faabd6cc107e469e2))
* **chrome:** restyle the chrome and annotation card from a host theme.css ([8124965](https://github.com/Hololoop-AI/review-surface/commit/81249654d52d90f5e6bb3555ce010008b112e845))
* **chrome:** rework threads, the footer and This session, and allow any file as an attachment ([3b2d468](https://github.com/Hololoop-AI/review-surface/commit/3b2d468e1faa5ce1d587b009375f29c2863ae6c7))
* **chrome:** send the page review from the This page chat with text and images ([8c77298](https://github.com/Hololoop-AI/review-surface/commit/8c77298eef1489c04e53bc8113a66c0d4f9ec370))
* **chrome:** several resizable, pinnable chat windows over a review page ([fe7432d](https://github.com/Hololoop-AI/review-surface/commit/fe7432d8c9fb9d2e610496a5031c7973a76c3bb7))
* **chrome:** the loading ring breathes like the Hololoop mark ([277d4fe](https://github.com/Hololoop-AI/review-surface/commit/277d4fecfb14bd00a3ecef0949f6ddab97ed43a3))
* **chrome:** This page chat sends the round with your text and images; Send page and end in the ⋮ menu ([0ddd7d0](https://github.com/Hololoop-AI/review-surface/commit/0ddd7d0cb2f7899c5360f0be5e3b25bbf761a48e))
* event log, page graph, and always-on server ([647225d](https://github.com/Hololoop-AI/review-surface/commit/647225d3b3d3541d411026789b72cd12cc9a365b))
* expand images to full size from a corner button ([2d7b521](https://github.com/Hololoop-AI/review-surface/commit/2d7b5210efa0d38413511194037691f8fe4e0c9e))
* journal every accepted feedback batch; add journal command ([9f42b4d](https://github.com/Hololoop-AI/review-surface/commit/9f42b4d6239f600671498d96830275c055eed53b))
* **queue:** keep queued notes on the server so they survive the tab and follow the reader across devices ([677bdaf](https://github.com/Hololoop-AI/review-surface/commit/677bdaf8166ac8c5326e644c59d4d51dca34077d))
* **queue:** keep queued notes on the server so they survive the tab and follow the reader across devices ([5128130](https://github.com/Hololoop-AI/review-surface/commit/512813008da1d244978e3ca5a0e945eaeb842185))
* remove the cross-page notification bell; the host app owns notifications ([d75caf5](https://github.com/Hololoop-AI/review-surface/commit/d75caf50365279754dfde4ce959b75a14d1339fc))
* **server:** allow one named local origin to frame the review chrome ([25b4cdb](https://github.com/Hololoop-AI/review-surface/commit/25b4cdbf47b5084dbca431fb933c53e65548642e))
* **server:** Cadre branding, faster page reveal, capped layout check, and loading ring ([7838dbb](https://github.com/Hololoop-AI/review-surface/commit/7838dbb9bf075c0d133361f3afee72063f2bbba0))
* **server:** GET /open?file=&lt;path&gt; resolves an artifact to its session ([c83a24a](https://github.com/Hololoop-AI/review-surface/commit/c83a24adda99212382115deca9debaa823914fe7))
* **server:** read-only GET /api/:key/agent-status for external dashboards ([322673f](https://github.com/Hololoop-AI/review-surface/commit/322673f9d48efc4586d44f91d539c398e271d740))
* **server:** report when a page was last viewed and whether it is unseen ([2bf5588](https://github.com/Hololoop-AI/review-surface/commit/2bf558823c0bfa5d3f54e475b5ee7312a471dfbc))
* the layout check covers the whole page instead of its first 800 elements ([3f2cb20](https://github.com/Hololoop-AI/review-surface/commit/3f2cb204f2f9a2cf6137629a39b617bc1fda17b0))
* **threads:** a host says when an agent's turn ended, so its trailing thinking stops reading as live at once ([46d4a3e](https://github.com/Hololoop-AI/review-surface/commit/46d4a3e5c5fadd26da1420d08417c8ab0ca8d7e8))
* **threads:** a resized chat window opens at its usual size next time, and the grips show only by the cursor ([2d3b48f](https://github.com/Hololoop-AI/review-surface/commit/2d3b48fb5a338f116c878c02f30ebff4414dd770))
* **threads:** chat windows resize by a grip on either top corner, on a computer, and each kind remembers its size ([e3365f0](https://github.com/Hololoop-AI/review-surface/commit/e3365f0b9383f98a20283d4fc3a86c88cde6fb93))
* **threads:** clear trailing "Thinking…" as soon as the host reports the agent's turn ended ([dc73f17](https://github.com/Hololoop-AI/review-surface/commit/dc73f170c30d5067b1727bf47745d423ea9e0fe1))
* **threads:** experiment - a new thread window appears straight in its free place (no glide), with a much fainter arrival light ([93c450c](https://github.com/Hololoop-AI/review-surface/commit/93c450ca37ee4ab54abe2242f01e52fcc728d9f1))
* **threads:** files show under the message they were sent with; a new reply opens at its start with the question above it; on a phone a button press keeps the text box's focus ([86cc451](https://github.com/Hololoop-AI/review-surface/commit/86cc4515aa25e3dd8e15da2b62b81e3063a047da))
* **threads:** one Threads window; threads archive from the list with Undo, each with its own countdown, and come back on a message; markers only for threads and annotations on an element, with previews that never overlap; every window drags by the annotation box's rules and closes the same way however it is closed; a footer row that pages by whole tabs, with arrows and +N only when a tab is out of view, and an accent Threads button with an unseen-replies badge; This session sends messages and files, and the review goes from the footer; any file can be attached in every window, shown the same way everywhere, non-images served only as downloads; only threads can be archived and the poll says to stop; AGENTS.md updated. ([5d6b1ab](https://github.com/Hololoop-AI/review-surface/commit/5d6b1abbc3643b69b947b3036663cf2b2418ccc5))
* **threads:** pin a thread window open; resizable Threads and Queued panels; your message at the top when a reply comes; thread markers stay with their round ([0162e61](https://github.com/Hololoop-AI/review-surface/commit/0162e61b0e78f7f850075fcaca5f94e6de89ac1e))
* **threads:** resize chat windows from every edge and corner; stop a resize whose release was missed; thread windows no longer reopen where they were dragged ([e697e08](https://github.com/Hololoop-AI/review-surface/commit/e697e082c0298397fb372316614316aa1dcd5c3b))
* **threads:** several chat windows at once ([977aee8](https://github.com/Hololoop-AI/review-surface/commit/977aee8b663d39bfa140fd22d2f52528063399c4))
* **threads:** the arrival light moves to the page - an element shown from the Queued list or a thread's tab or list fades in an accent edge with a 2px halo, holds, and fades (1.6s); thread windows no longer light on arrival ([bc25fde](https://github.com/Hololoop-AI/review-surface/commit/bc25fde1c89ab585476d9dce354aa9cbabb909c2))
* **threads:** the page light traces what it lights - the element's own rounded corners, chosen words line by line - and runs 1.5s ([9631b80](https://github.com/Hololoop-AI/review-surface/commit/9631b8056692cc2e1e973e60fc48de1a8fad5396))


### Bug Fixes

* **attachments:** image upload and delete work behind a host's proxy ([66b8a00](https://github.com/Hololoop-AI/review-surface/commit/66b8a00a3ea4f45774bb3857f99c03ee816ece8f))
* **chrome:** a chat window draws its unsent files once it shows - an upload that finished while the window was closed read "Uploading…" when it opened again ([75b69a4](https://github.com/Hololoop-AI/review-surface/commit/75b69a4de76050e8376ba8c07ef335c8e28ea7b1))
* **chrome:** a reopened tab catches up on what it missed while hidden ([5767690](https://github.com/Hololoop-AI/review-surface/commit/57676901556f2947eb93e3399e00944ddb28a4fd))
* **chrome:** a zoom no longer hides the phone footer, and Send stays on screen at 320px ([1420b94](https://github.com/Hololoop-AI/review-surface/commit/1420b948037a06028e3056964585e0c4acb00acd))
* **chrome:** close floating windows on outside click, scroll section links smoothly, edit queued notes in place ([b0cf0c2](https://github.com/Hololoop-AI/review-surface/commit/b0cf0c2d1cbc8c88d92a5b211bed7d765805cb15))
* **chrome:** give each chat window its own state and draw unsent file chips when a window shows ([1ad5bea](https://github.com/Hololoop-AI/review-surface/commit/1ad5beaf405de2e20c40b75e84dfdb2de4695b0a))
* **chrome:** hidden review tabs release their live connection and catch up when shown ([cc6d895](https://github.com/Hololoop-AI/review-surface/commit/cc6d8953cac53d0f9284ab86d1e18fa61602f53f))
* **chrome:** keep the phone footer visible under zoom and keep Send on screen at 320px ([95f5f23](https://github.com/Hololoop-AI/review-surface/commit/95f5f2391511c12fc229618afe979520345772cd))
* **chrome:** load ended sessions read-only instead of covering them ([8448ea6](https://github.com/Hololoop-AI/review-surface/commit/8448ea6d7397dc11d44ff3d4d8e8090f70121421))
* **chrome:** the thread window's status follows the thread ([771e973](https://github.com/Hololoop-AI/review-surface/commit/771e9732fe037d25cb797adb73ec36de7673264f))
* **chrome:** the thread window's status follows the thread ([93401e9](https://github.com/Hololoop-AI/review-surface/commit/93401e91ed7fbacf19b50c9b9137044a83d06ec9))
* keep the annotation card above the phone keyboard ([c275ffa](https://github.com/Hololoop-AI/review-surface/commit/c275ffafe2128f31d6636cd5c9c629b94f904f32))
* open the note box by the click on elements taller than the screen ([4a39497](https://github.com/Hololoop-AI/review-surface/commit/4a39497d9b5c1f887c603263729a96519748fdcb))
* polish queued-note controls and fix jumps to the wrong block ([5561b66](https://github.com/Hololoop-AI/review-surface/commit/5561b663178e7fb8cf89747a22432c874b522b2e))
* **queue:** an edit that reached the server survives another device removing or sending an older copy ([b29db1b](https://github.com/Hololoop-AI/review-surface/commit/b29db1b08b2d9312cea78fda92436a33fa2f4245))
* **server:** image attachments upload and delete behind a host's proxy ([ca3e49a](https://github.com/Hololoop-AI/review-surface/commit/ca3e49a8d17b2f0a24636ca7aa49f5c10de03994))
* slim the chat-window footer to one Attach files / Send row ([a06f641](https://github.com/Hololoop-AI/review-surface/commit/a06f641595d668b0f2627a123a1f1ee5d528a9bd))
* the page frame allows fullscreen ([d8a38d6](https://github.com/Hololoop-AI/review-surface/commit/d8a38d680faaed053a57ed58bd1667f336f285b4))
* **threads:** a new reply in This session stays where it was placed; windows and panels no longer drag; a pin clears when its window reopens and This session has one; the Threads panel opens above a pinned window ([c97dbc7](https://github.com/Hololoop-AI/review-surface/commit/c97dbc7aa578a39196d67ed62c0ced00328b84eb))
* **threads:** a new thread window moves itself to the first free place, in rows that cascade one step up and right when full, and flashes on arrival; the others stay put ([bd1248c](https://github.com/Hololoop-AI/review-surface/commit/bd1248ce22fff98cf0be2ce9c29a42685ca5566f))
* **threads:** a redraw that brings nothing new leaves the view where it is ([c100146](https://github.com/Hololoop-AI/review-surface/commit/c100146b11c8906725d31270a76cd0da6035a6a8))
* **threads:** a thread from its tab opens as from the Threads panel; windows in the way of one opening in its own place glide aside and back; a passage shows as an annotation's does, from the list as a queued note, from its marker as its marker; the annotation box grows in place; the pin glint drops its tip; a lighter arrow ([96bfcad](https://github.com/Hololoop-AI/review-surface/commit/96bfcad433aea949348579cafd5ae1d47d47ed2f))
* **threads:** a window with no room to step aside steps out 28px from under the new one; a subtler pin glint; a smaller chevron for More below ([79b08d2](https://github.com/Hololoop-AI/review-surface/commit/79b08d213c4e20b99e8d121386ce1f51574eb145))
* **threads:** an arrival you can see - the accent border with a tight 2px halo, held briefly, then one fade; the drop shadow unchanged throughout ([13a73b7](https://github.com/Hololoop-AI/review-surface/commit/13a73b714f9097c492d0eabbdd27bcbff9d4fafc))
* **threads:** architecture review - a thread's passage is lit only on its own page, never sent to a host's frame; the element-text cut and the whole-element test share one length, tested ([1d0a4bb](https://github.com/Hololoop-AI/review-surface/commit/1d0a4bb5b376233b0a13a8a4ef9ac5d93c9ab44d))
* **threads:** drop the footer's thread-count summary ([c412b47](https://github.com/Hololoop-AI/review-surface/commit/c412b4744d736849add621616025a91b42da6feb))
* **threads:** due-diligence fixes - a scroll and its More below stay in their own window; deferred scrolls keep the window they were for; sends and feed redraws answer in their window and give the front one back; a window pushed twice goes back to where it first was; closed windows leave the stacking order; a phone closes a window pinned on a wider screen and drops wider-screen geometry; a card still open relights its passage; message contract documented; browser test for several windows ([5e96ff7](https://github.com/Hololoop-AI/review-surface/commit/5e96ff78f6cca75c6ce9ebdb490b7b6bc56d7c0f))
* **threads:** due-diligence fixes - markers compare words without whitespace; expired files say so; 'More below' never stale; size cap and pin survive what they should; redraw order; one attachment URL; contract notes ([3697ba1](https://github.com/Hololoop-AI/review-surface/commit/3697ba1ccf9501673e9d41b41345d627b634a30a))
* **threads:** full screen fills the screen for a thread window too, and belongs to the window it was asked for ([421f530](https://github.com/Hololoop-AI/review-surface/commit/421f53016fbba1f9fd0facc5d4dd191d7b167b60))
* **threads:** full screen fills the screen for thread windows and stays with the window it was asked for ([c371c55](https://github.com/Hololoop-AI/review-surface/commit/c371c5597bb7ada11d9d8671033668fa24fa5669))
* **threads:** no glide to a free place; the arrival is a single fade of the window's own border, and the pinned flash no longer animates the drop shadow ([c030ec2](https://github.com/Hololoop-AI/review-surface/commit/c030ec2a406ec4eb88bbba1965cb6039003f2d2a))
* **threads:** nothing closes a pinned window; a thread picked from the panel opens in its place; Send back on the right in thread windows; a quieter arrow; cascading measured from the window in front ([e0cdfef](https://github.com/Hololoop-AI/review-surface/commit/e0cdfef116c242cfb96827aa17c18ab335eb8293))
* **threads:** pre-ship review - a page light's hidden line boxes come back on reflow and it waits for a passage that lays out late; free places only let the cascade's own windows lie under them; guards for pages without layout; comments brought up to date ([b4509db](https://github.com/Hololoop-AI/review-surface/commit/b4509dbacb2b3636ab30a2725c19ca817768b15b))
* **threads:** remove the threads footer's count summary ([94f1ab0](https://github.com/Hololoop-AI/review-surface/commit/94f1ab0c70d3ab7ff285afc5eb69feeb81cbda95))
* **threads:** several windows - review fixes ([b4b933d](https://github.com/Hololoop-AI/review-surface/commit/b4b933d2ba1933a9749de6cd80e8d26e709db2e8))
* **threads:** size phone chat windows for the keyboard only while it takes room ([6e5f0cf](https://github.com/Hololoop-AI/review-surface/commit/6e5f0cf3cb53a0642ab47f6281e2eee4627f101b))
* **threads:** stale Thinking… in This session; phone keyboard in the Threads panel; Attach files while typing ([48aa751](https://github.com/Hololoop-AI/review-surface/commit/48aa7511a40a8be21d0578a237a3bc002851fa89))
* **threads:** stale Thinking… status, phone keyboard in the Threads panel, Attach files while typing ([a3ae8f0](https://github.com/Hololoop-AI/review-surface/commit/a3ae8f0b090e922e5fe17c2f5fde074276abb82d))
* **threads:** thread windows drag again (only the Threads panel stays put); grab cursor only where a window moves; '&lt; Threads' opens the panel in its own place; 'More below' in chat windows ([72b61a2](https://github.com/Hololoop-AI/review-surface/commit/72b61a25b45238018f11229d1a6f03828ff228a1))
* **threads:** windows keep clear of each other, cascading only without room; a pinned window's pin glints when something would have closed it; a press brings the Threads panel to the front; a thread's passage lights up as it opens; windows stack under the bar's menus; the arrow sits in a fade and bobs ([574360e](https://github.com/Hololoop-AI/review-surface/commit/574360e98c897e5f2f8abee57b9e33497a422909))
* **threads:** windows stepping out from under a new one take successive steps instead of overlaying; a softer glint; the arrow's line matches the minimize button ([ada1c87](https://github.com/Hololoop-AI/review-surface/commit/ada1c87a3174c3f7fe1fdaa566fcfecd2d4d9c2e))
* **threads:** windows take keyboard size only when a keyboard takes room; Threads panel sits on the footer on a phone; no "Sent" notices ([350b3bc](https://github.com/Hololoop-AI/review-surface/commit/350b3bc51f169ad50ddf1abad47ec0d5d9b4ee34))
* **threads:** windows with no room cascade with the newest in front - the window just covered takes the first step, older ones step further, and all step back in when it closes; a fainter glint fill ([bdbcde7](https://github.com/Hololoop-AI/review-surface/commit/bdbcde747d1c4cfa7013948b2f515d9ddc3e1993))


### Performance Improvements

* **chrome:** a hidden tab closes its live stream and catches up when shown ([708d93b](https://github.com/Hololoop-AI/review-surface/commit/708d93b7c8e7daf32d44dd797fe8646aaa29cbe4))
* pages show as soon as they look final, and the layout check and page copy run without repeated layout reads ([bb7ade3](https://github.com/Hololoop-AI/review-surface/commit/bb7ade3848460d85d8ddf90183c9fb332c968b27))
* **server:** cache session reads and gzip review page assets ([73e1d48](https://github.com/Hololoop-AI/review-surface/commit/73e1d48b16c2dff9796cbea2c8bb80ef229401f6))
* **server:** review pages load fast over a slow link ([76cb828](https://github.com/Hololoop-AI/review-surface/commit/76cb8284193db03eabdf304c3293c7badd6037cd))
* the layout check covers the first 2,000 elements and every control after them ([33d4619](https://github.com/Hololoop-AI/review-surface/commit/33d46195ed391f0c486c8a0eabac97c8925a1b12))

## [0.1.56](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.55...review-surface-v0.1.56) (2026-08-22)


### Bug Fixes

* replace clipped mobile conversation with bottom sheet ([#275](https://github.com/kunchenguid/review-surface/issues/275)) ([7d4e5a9](https://github.com/kunchenguid/review-surface/commit/7d4e5a9fe09dfa21e8edafb4252bc757ecf44a29))

## [0.1.55](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.54...review-surface-v0.1.55) (2026-08-21)


### Bug Fixes

* **server:** restore taken feedback when a long-poll client disconnects ([#270](https://github.com/kunchenguid/review-surface/issues/270)) ([3b2c10f](https://github.com/kunchenguid/review-surface/commit/3b2c10f58dcbc95b81a8f17c48a960a9f5aee379))

## [0.1.54](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.53...review-surface-v0.1.54) (2026-08-20)


### Features

* **attachments:** support image paste, drop, and picker uploads in the conversation composer ([#248](https://github.com/kunchenguid/review-surface/issues/248)) ([4726242](https://github.com/kunchenguid/review-surface/commit/47262422fe34efb8373909775d3532b7eb354bdc))


### Bug Fixes

* add semantic names to table annotations ([#256](https://github.com/kunchenguid/review-surface/issues/256)) ([d27e2e8](https://github.com/kunchenguid/review-surface/commit/d27e2e8b489a3504cb1620c61dffc6d79afcae49))
* **chrome:** recover a review that never finishes loading ([#268](https://github.com/kunchenguid/review-surface/issues/268)) ([30ef253](https://github.com/kunchenguid/review-surface/commit/30ef25389f409464a6f0a7d0121830e4a9335242))
* **cli:** put poll feedback ahead of the DOM snapshot in output ([#266](https://github.com/kunchenguid/review-surface/issues/266)) ([9f42941](https://github.com/kunchenguid/review-surface/commit/9f429413694b28e1d968af0ac5061e4efe4a7234))
* let artifact popups escape the iframe sandbox ([#258](https://github.com/kunchenguid/review-surface/issues/258)) ([c62b5f9](https://github.com/kunchenguid/review-surface/commit/c62b5f9606c06569df6a51949bae3d53e065dfc8))
* preserve Mermaid label line breaks ([#237](https://github.com/kunchenguid/review-surface/issues/237)) ([c7db61c](https://github.com/kunchenguid/review-surface/commit/c7db61c438e290a04c3c403625c1351699b9d326))
* **server:** keep sends available while an agent works and stop losing feedback on closed polls ([#265](https://github.com/kunchenguid/review-surface/issues/265)) ([cc186c2](https://github.com/kunchenguid/review-surface/commit/cc186c208e2cf5b30ffee782eda78b38ca79d387))
* **server:** reject foreign origins on mutating routes ([#257](https://github.com/kunchenguid/review-surface/issues/257)) ([ec50b1e](https://github.com/kunchenguid/review-surface/commit/ec50b1e7304466fd559e6c06b3259b3d2da6189e))

## [0.1.53](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.52...review-surface-v0.1.53) (2026-08-18)


### Bug Fixes

* avoid phantom whiteboard conflicts ([#252](https://github.com/kunchenguid/review-surface/issues/252)) ([196d24f](https://github.com/kunchenguid/review-surface/commit/196d24f132e6361a432509e8f634ba16b8976154))

## [0.1.52](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.51...review-surface-v0.1.52) (2026-08-15)


### Bug Fixes

* **whiteboard:** preserve Mermaid node label line breaks in Excalidraw ([#246](https://github.com/kunchenguid/review-surface/issues/246)) ([2dd70d8](https://github.com/kunchenguid/review-surface/commit/2dd70d8db771bf5bf1742a186a1ed196e1a16881))

## [0.1.51](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.50...review-surface-v0.1.51) (2026-08-14)


### Features

* **attachments:** attach reference images to annotations and deliver them to the agent ([#188](https://github.com/kunchenguid/review-surface/issues/188)) ([3b25cbd](https://github.com/kunchenguid/review-surface/commit/3b25cbd00ae3406c79c681ca24d751a5bc84e761))

## [0.1.50](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.49...review-surface-v0.1.50) (2026-08-11)


### Bug Fixes

* **server:** harden feedback submission boundaries ([#235](https://github.com/kunchenguid/review-surface/issues/235)) ([89412ca](https://github.com/kunchenguid/review-surface/commit/89412ca1c0c8490476edffa065317cd0e093afc8))

## [0.1.49](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.48...review-surface-v0.1.49) (2026-08-11)


### Bug Fixes

* **server:** confine artifact asset route by realpath (symlink-escape hardening) ([#194](https://github.com/kunchenguid/review-surface/issues/194)) ([6215658](https://github.com/kunchenguid/review-surface/commit/62156587cd163f14e90c0e7014492d1961afa5f7))

## [0.1.48](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.47...review-surface-v0.1.48) (2026-08-10)


### Features

* **cli:** guard against invisible unpainted artifacts ([#230](https://github.com/kunchenguid/review-surface/issues/230)) ([b285c40](https://github.com/kunchenguid/review-surface/commit/b285c40a55a4d84fdb321923794eff13f6fb5543))


### Bug Fixes

* streamline invisible artifact guidance ([#232](https://github.com/kunchenguid/review-surface/issues/232)) ([232972b](https://github.com/kunchenguid/review-surface/commit/232972beba9e0e4e75682c98f2aeb2cf01532122))

## [0.1.47](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.46...review-surface-v0.1.47) (2026-08-09)


### Bug Fixes

* **chrome:** remove persistent layout issue banner ([#226](https://github.com/kunchenguid/review-surface/issues/226)) ([fb9107e](https://github.com/kunchenguid/review-surface/commit/fb9107e2d1e8e1820d93ad977a121f34a66e13be))

## [0.1.46](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.45...review-surface-v0.1.46) (2026-08-07)


### Features

* add multiplexed event stream foundation ([#212](https://github.com/kunchenguid/review-surface/issues/212)) ([34ed7f3](https://github.com/kunchenguid/review-surface/commit/34ed7f39875e472546935237b0f545d08a54f828))
* **cli:** add self-contained Agent Plugin support ([#223](https://github.com/kunchenguid/review-surface/issues/223)) ([8b43c21](https://github.com/kunchenguid/review-surface/commit/8b43c21f4a6d4d8096db63601dce4f31a48a68a4))


### Bug Fixes

* **cli:** make version checks near-instant ([#222](https://github.com/kunchenguid/review-surface/issues/222)) ([8ef64df](https://github.com/kunchenguid/review-surface/commit/8ef64dff4980a367a904aff7f24a0d7edcba191c))
* restore long-poll-only feedback delivery ([#214](https://github.com/kunchenguid/review-surface/issues/214)) ([7c64184](https://github.com/kunchenguid/review-surface/commit/7c64184adce8b2b18c1cb072779305303b8079d9))

## [0.1.45](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.44...review-surface-v0.1.45) (2026-07-31)


### Features

* add passive layout warning triage ([#210](https://github.com/kunchenguid/review-surface/issues/210)) ([3c75e1f](https://github.com/kunchenguid/review-surface/commit/3c75e1f86350a78bbad21b1779e559cd11738e52))

## [0.1.44](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.43...review-surface-v0.1.44) (2026-07-23)


### Bug Fixes

* **cli:** suppress recurring poll wait ticks outside interactive terminals ([#179](https://github.com/kunchenguid/review-surface/issues/179)) ([50b0fac](https://github.com/kunchenguid/review-surface/commit/50b0facb61b5fc36cb1737e33b20d2894a64323b))
* execute every PR body compliance event ([#197](https://github.com/kunchenguid/review-surface/issues/197)) ([f5a1ecb](https://github.com/kunchenguid/review-surface/commit/f5a1ecb8e32cfa7eb61bc7c713befd99b180e121))

## [0.1.43](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.42...review-surface-v0.1.43) (2026-07-22)


### Features

* **server:** support non-loopback hosts and reverse proxies ([879794a](https://github.com/kunchenguid/review-surface/commit/879794adf947d9ff8da18df013da82c0d604f695))


### Bug Fixes

* **server:** clear delivered-feedback working presence on agent reply ([#161](https://github.com/kunchenguid/review-surface/issues/161)) ([50a5477](https://github.com/kunchenguid/review-surface/commit/50a54774b1dfcaa96fce46765e6b156b5a8eab1d))
* **server:** reject trailing garbage after a bracketed IPv6 Host ([c229ef4](https://github.com/kunchenguid/review-surface/commit/c229ef49618a7f042b7004ca57e5a5733938e92f))
* **server:** validate the Host header to close DNS rebinding ([f016972](https://github.com/kunchenguid/review-surface/commit/f016972251556a83cd4712cf081a475cfcf3646a))

## [0.1.42](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.41...review-surface-v0.1.42) (2026-07-14)


### Bug Fixes

* **skill:** require observable poll wake paths ([#174](https://github.com/kunchenguid/review-surface/issues/174)) ([15979b6](https://github.com/kunchenguid/review-surface/commit/15979b62e6bf57f99fdbc95015e5359363168303))

## [0.1.41](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.40...review-surface-v0.1.41) (2026-07-14)


### Bug Fixes

* **cli:** keep Codex polls attached to active turns ([#165](https://github.com/kunchenguid/review-surface/issues/165)) ([ab31405](https://github.com/kunchenguid/review-surface/commit/ab31405882f950696a2ddc79deb90d4caada7543))
* **whiteboard:** prevent Excalidraw label clipping ([#173](https://github.com/kunchenguid/review-surface/issues/173)) ([ffe54f0](https://github.com/kunchenguid/review-surface/commit/ffe54f01c305b9732b8795695dc3706c5a8dccc3))

## [0.1.40](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.39...review-surface-v0.1.40) (2026-07-11)


### Features

* edit Mermaid diagrams as whiteboards ([#166](https://github.com/kunchenguid/review-surface/issues/166)) ([94a181c](https://github.com/kunchenguid/review-surface/commit/94a181c2954d5ad49249d85681be61a0385ec47a))

## [0.1.39](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.38...review-surface-v0.1.39) (2026-07-10)


### Bug Fixes

* **chrome:** add conversation empty state ([#155](https://github.com/kunchenguid/review-surface/issues/155)) ([6c81509](https://github.com/kunchenguid/review-surface/commit/6c81509c098cafc646c0c3d5fd7e4f462cf30cb1))
* sync Mermaid diagrams with page themes ([#162](https://github.com/kunchenguid/review-surface/issues/162)) ([957eab4](https://github.com/kunchenguid/review-surface/commit/957eab4c11474a6ae15988a9b10d64ad08670a73))

## [0.1.38](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.37...review-surface-v0.1.38) (2026-07-08)


### Bug Fixes

* make Send & End a top-level composer action ([#153](https://github.com/kunchenguid/review-surface/issues/153)) ([094bb40](https://github.com/kunchenguid/review-surface/commit/094bb40170e1718f3f8badbd627dbea6dd0b9536))

## [0.1.37](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.36...review-surface-v0.1.37) (2026-07-07)


### Features

* **server:** surface artifact favicon and title on the Review Surface tab ([#116](https://github.com/kunchenguid/review-surface/issues/116)) ([8b9f79f](https://github.com/kunchenguid/review-surface/commit/8b9f79f0c36523403cec8e05b89b500a2e8902bd))


### Bug Fixes

* **chrome:** keep composer visible with long feedback queues ([#146](https://github.com/kunchenguid/review-surface/issues/146)) ([a36aeb6](https://github.com/kunchenguid/review-surface/commit/a36aeb676eef161bd58b227a1e171fa2f6b5e071))

## [0.1.36](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.35...review-surface-v0.1.36) (2026-07-03)


### Features

* **chrome:** add annotate/explore mode hotkey ([#138](https://github.com/kunchenguid/review-surface/issues/138)) ([9d3e4f2](https://github.com/kunchenguid/review-surface/commit/9d3e4f28132c969d0d1975ee526c3beb33a47259))
* **sdk:** first-class zoomable, annotatable mermaid diagrams ([#124](https://github.com/kunchenguid/review-surface/issues/124)) ([e295450](https://github.com/kunchenguid/review-surface/commit/e2954503e11d334bf2135f7c64902ea59056ec33))

## [0.1.35](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.34...review-surface-v0.1.35) (2026-07-02)


### Bug Fixes

* respect user-ended Review Surface sessions ([#132](https://github.com/kunchenguid/review-surface/issues/132)) ([8ca248b](https://github.com/kunchenguid/review-surface/commit/8ca248bc4334316460566fccdd1ef33353b74626))

## [0.1.34](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.33...review-surface-v0.1.34) (2026-07-02)


### Bug Fixes

* improve layout audit accuracy and warning persistence ([#129](https://github.com/kunchenguid/review-surface/issues/129)) ([6d91f4b](https://github.com/kunchenguid/review-surface/commit/6d91f4b5f4fe6c198b7599a71041bf25a9f295b2))

## [0.1.33](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.32...review-surface-v0.1.33) (2026-07-01)


### Features

* add artifact export and hosted sharing ([#123](https://github.com/kunchenguid/review-surface/issues/123)) ([d7deba1](https://github.com/kunchenguid/review-surface/commit/d7deba16aec45a5752a853303f60b5c8dc45e535))
* **cli:** add GitHub Copilot CLI session start hook support ([#106](https://github.com/kunchenguid/review-surface/issues/106)) ([0b3e28e](https://github.com/kunchenguid/review-surface/commit/0b3e28eae0a139540b7b274293cea98d49961dc4))
* **cli:** tell agents to screenshot existing UI instead of describing it ([#113](https://github.com/kunchenguid/review-surface/issues/113)) ([2189f60](https://github.com/kunchenguid/review-surface/commit/2189f601b147062a69633381d893886a2201361b))
* disclose ht-ml.app in share flows ([#126](https://github.com/kunchenguid/review-surface/issues/126)) ([cd6016a](https://github.com/kunchenguid/review-surface/commit/cd6016a3381ad713c5340db0bf8b53e36ed3ef9c))


### Bug Fixes

* **chrome:** center circular close button icons ([#125](https://github.com/kunchenguid/review-surface/issues/125)) ([47deaef](https://github.com/kunchenguid/review-surface/commit/47deaef107cac56deda4dcab5e9c6d903f9e42b4))

## [0.1.32](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.31...review-surface-v0.1.32) (2026-06-27)


### Features

* add layout audit curtain gate ([#97](https://github.com/kunchenguid/review-surface/issues/97)) ([0fa3968](https://github.com/kunchenguid/review-surface/commit/0fa3968fdf1f7184f52a8d5eb6eeeccc106b46cb))
* **cli:** add Review Surface playbook routing guidance ([#99](https://github.com/kunchenguid/review-surface/issues/99)) ([03cb069](https://github.com/kunchenguid/review-surface/commit/03cb0696ed1c5069db8b464e7299fd87098b1fff))
* **cli:** expose SDK self-update command ([#110](https://github.com/kunchenguid/review-surface/issues/110)) ([26473c7](https://github.com/kunchenguid/review-surface/commit/26473c72e715986cee7130dfea8402007fc9e522))
* report browser layout warnings through poll ([#95](https://github.com/kunchenguid/review-surface/issues/95)) ([4809102](https://github.com/kunchenguid/review-surface/commit/480910213eb2f12d2c4c514ee4a5c1f03ce1655f))


### Bug Fixes

* let summary controls toggle in annotation mode ([#100](https://github.com/kunchenguid/review-surface/issues/100)) ([3eb70c6](https://github.com/kunchenguid/review-surface/commit/3eb70c6e8ccdcdbc725b5d282327b0cc08dd1868))

## [0.1.31](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.30...review-surface-v0.1.31) (2026-06-16)


### Bug Fixes

* supersede unsent input choices ([#92](https://github.com/kunchenguid/review-surface/issues/92)) ([352dd0d](https://github.com/kunchenguid/review-surface/commit/352dd0d91d00f7914e23282b4b036eaa1ba7ecd2))

## [0.1.30](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.29...review-surface-v0.1.30) (2026-06-14)


### Bug Fixes

* clarify artifact design system guidance ([#89](https://github.com/kunchenguid/review-surface/issues/89)) ([6486407](https://github.com/kunchenguid/review-surface/commit/64864071f739344e3c148e4d570430e0495de586))

## [0.1.29](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.28...review-surface-v0.1.29) (2026-06-12)


### Features

* rename diff playbook to code ([#85](https://github.com/kunchenguid/review-surface/issues/85)) ([0e3487f](https://github.com/kunchenguid/review-surface/commit/0e3487f3bd95ca9a1902fb1dfbb462c7d218fe44))

## [0.1.28](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.27...review-surface-v0.1.28) (2026-06-11)


### Features

* **server:** configurable bind address and link hostname ([#61](https://github.com/kunchenguid/review-surface/issues/61)) ([4bbdafd](https://github.com/kunchenguid/review-surface/commit/4bbdafd3dc41233540b07e034359973506bef6d9))
* **skills:** add Hermes metadata to review-surface skill ([#82](https://github.com/kunchenguid/review-surface/issues/82)) ([e634c23](https://github.com/kunchenguid/review-surface/commit/e634c232ec64e97be2643b33235d3fe4c39eb6b8))


### Bug Fixes

* **skills:** hide internal agent skills from discovery ([#80](https://github.com/kunchenguid/review-surface/issues/80)) ([a4bd520](https://github.com/kunchenguid/review-surface/commit/a4bd520bbbda62a06de6a8c592cd5aebdc5ef055))

## [0.1.27](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.26...review-surface-v0.1.27) (2026-06-11)


### Bug Fixes

* improve Review Surface design fallback guidance ([#78](https://github.com/kunchenguid/review-surface/issues/78)) ([db9f294](https://github.com/kunchenguid/review-surface/commit/db9f2943a19ef626ccc233d7b4d66dafdf52cc51))

## [0.1.26](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.25...review-surface-v0.1.26) (2026-06-11)


### Bug Fixes

* **cli:** make interrupted poll guidance reliable ([#76](https://github.com/kunchenguid/review-surface/issues/76)) ([1a01e26](https://github.com/kunchenguid/review-surface/commit/1a01e2603a545bea773e5126beb653ba84d1a8b5))

## [0.1.25](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.24...review-surface-v0.1.25) (2026-06-11)


### Bug Fixes

* **cli:** improve poll and design guidance ([#74](https://github.com/kunchenguid/review-surface/issues/74)) ([302efac](https://github.com/kunchenguid/review-surface/commit/302efac1c73e486a01486dd394bc49f79fd8ae7b))

## [0.1.24](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.23...review-surface-v0.1.24) (2026-06-11)


### Features

* **cli:** guide agents to combine relevant playbooks ([#73](https://github.com/kunchenguid/review-surface/issues/73)) ([d0c6e47](https://github.com/kunchenguid/review-surface/commit/d0c6e47d9eaed2efb40c0a14a152ffb8f602900e))


### Bug Fixes

* Add Ctrl+Enter immediate-send shortcut to the annotation card ([#71](https://github.com/kunchenguid/review-surface/issues/71)) ([9922767](https://github.com/kunchenguid/review-surface/commit/9922767ca7f7eb5e4bec02345464fcf107fab42c))

## [0.1.23](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.22...review-surface-v0.1.23) (2026-06-10)


### Features

* **skill:** support /review-surface invocation ([#67](https://github.com/kunchenguid/review-surface/issues/67)) ([cd87b1f](https://github.com/kunchenguid/review-surface/commit/cd87b1f057848b1114ad414e99c27808ad044222))

## [0.1.22](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.21...review-surface-v0.1.22) (2026-06-10)


### Features

* sync review-surface design skill to v2 ([#65](https://github.com/kunchenguid/review-surface/issues/65)) ([d9cfc9d](https://github.com/kunchenguid/review-surface/commit/d9cfc9d42ae8a7875626878d10711cd20f23f2af))

## [0.1.21](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.20...review-surface-v0.1.21) (2026-06-10)


### Features

* **chrome:** align editor chrome with v2 UI ([#63](https://github.com/kunchenguid/review-surface/issues/63)) ([da6c19e](https://github.com/kunchenguid/review-surface/commit/da6c19ec4882024a55333adc83ca481ec16d09c8))

## [0.1.20](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.19...review-surface-v0.1.20) (2026-06-07)


### Features

* send on Enter in chat input and annotation card ([#58](https://github.com/kunchenguid/review-surface/issues/58)) ([e88679f](https://github.com/kunchenguid/review-surface/commit/e88679f6a02a3ba4fdd6424d569e34f919025077))
* **skills:** add installable Review Surface agent skill ([#59](https://github.com/kunchenguid/review-surface/issues/59)) ([5f7cb2e](https://github.com/kunchenguid/review-surface/commit/5f7cb2e4263220ff38f63117ae6293616278fdf6))

## [0.1.19](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.18...review-surface-v0.1.19) (2026-06-05)


### Bug Fixes

* allow native form controls during annotation ([#56](https://github.com/kunchenguid/review-surface/issues/56)) ([e355502](https://github.com/kunchenguid/review-surface/commit/e355502fb312620108c2dcd38b4280a23e9e27e1))

## [0.1.18](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.17...review-surface-v0.1.18) (2026-05-27)


### Features

* **cli:** add server shutdown controls ([#54](https://github.com/kunchenguid/review-surface/issues/54)) ([33c5b45](https://github.com/kunchenguid/review-surface/commit/33c5b4549693d7c8fb5ca8dc59595dcf9377b4cd))

## [0.1.17](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.16...review-surface-v0.1.17) (2026-05-24)


### Features

* **cli:** broaden plan playbook guidance ([#52](https://github.com/kunchenguid/review-surface/issues/52)) ([aa533c4](https://github.com/kunchenguid/review-surface/commit/aa533c42c77a696ac0817402688b17cf29c5bdd5))

## [0.1.16](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.15...review-surface-v0.1.16) (2026-05-24)


### Bug Fixes

* **cli:** prioritize project design guidance ([#50](https://github.com/kunchenguid/review-surface/issues/50)) ([ee782c0](https://github.com/kunchenguid/review-surface/commit/ee782c04d737d888f9f3b3bae1916137d791516b))

## [0.1.15](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.14...review-surface-v0.1.15) (2026-05-23)


### Bug Fixes

* preserve artifact scroll on hot reload ([#48](https://github.com/kunchenguid/review-surface/issues/48)) ([81599a1](https://github.com/kunchenguid/review-surface/commit/81599a1f70ff08732b4a809e8634f5f4942b9d3b))

## [0.1.14](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.13...review-surface-v0.1.14) (2026-05-23)


### Bug Fixes

* **cli:** require explicit agent hook setup ([#46](https://github.com/kunchenguid/review-surface/issues/46)) ([4a250b8](https://github.com/kunchenguid/review-surface/commit/4a250b843edbe4204599526c753bc94b798c9785))

## [0.1.13](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.12...review-surface-v0.1.13) (2026-05-23)


### Bug Fixes

* support local artifact assets in hidden directories ([#44](https://github.com/kunchenguid/review-surface/issues/44)) ([2528e8e](https://github.com/kunchenguid/review-surface/commit/2528e8e571cfd0ed299be842df9943c56868f4ac))

## [0.1.12](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.11...review-surface-v0.1.12) (2026-05-16)


### Bug Fixes

* harden feedback polling and queued prompts ([#41](https://github.com/kunchenguid/review-surface/issues/41)) ([ec1e664](https://github.com/kunchenguid/review-surface/commit/ec1e6643533a01f93389532d382897b0451201ee))

## [0.1.11](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.10...review-surface-v0.1.11) (2026-05-15)


### Bug Fixes

* keep Review Surface artifacts portable by default ([#40](https://github.com/kunchenguid/review-surface/issues/40)) ([6dc80bc](https://github.com/kunchenguid/review-surface/commit/6dc80bc6d411a19c48d14444d8aa2a13afdaf58f))
* **server:** prevent live reload watcher stalls ([#38](https://github.com/kunchenguid/review-surface/issues/38)) ([cc1c841](https://github.com/kunchenguid/review-surface/commit/cc1c8411d3410b591fd5d1de945ba93c889af0e7))

## [0.1.10](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.9...review-surface-v0.1.10) (2026-05-14)


### Bug Fixes

* **cli:** require polling before user replies ([#33](https://github.com/kunchenguid/review-surface/issues/33)) ([c23c86c](https://github.com/kunchenguid/review-surface/commit/c23c86c499cd16d7cf23ee7d48dca8ee7b74f174))

## [0.1.9](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.8...review-surface-v0.1.9) (2026-05-13)


### Bug Fixes

* **server:** track agent presence across polling states ([#31](https://github.com/kunchenguid/review-surface/issues/31)) ([351d7b4](https://github.com/kunchenguid/review-surface/commit/351d7b4174fb4f64b7683ea85a93537ecbb33ad3))

## [0.1.8](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.7...review-surface-v0.1.8) (2026-05-13)


### Bug Fixes

* trigger release ([9bbf27f](https://github.com/kunchenguid/review-surface/commit/9bbf27fe77f0e8baa656b577e27fc536d3c7474a))

## [0.1.7](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.6...review-surface-v0.1.7) (2026-05-12)


### Features

* add input feedback controls ([#17](https://github.com/kunchenguid/review-surface/issues/17)) ([8eda036](https://github.com/kunchenguid/review-surface/commit/8eda036cfd6604823fad4945f9970b32a40e520a))

## [0.1.6](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.5...review-surface-v0.1.6) (2026-05-12)


### Features

* **cli:** inject packaged design assets ([#16](https://github.com/kunchenguid/review-surface/issues/16)) ([2eb6170](https://github.com/kunchenguid/review-surface/commit/2eb61706823257a677bd8490e97bfe20a98080fa))


### Bug Fixes

* upgrade axi js sdk ([#14](https://github.com/kunchenguid/review-surface/issues/14)) ([dfb07f8](https://github.com/kunchenguid/review-surface/commit/dfb07f8862867f07e907c5ad975e14738c0992b2))

## [0.1.5](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.4...review-surface-v0.1.5) (2026-05-12)


### Features

* **cli:** add artifact guidance playbooks ([#12](https://github.com/kunchenguid/review-surface/issues/12)) ([b13f033](https://github.com/kunchenguid/review-surface/commit/b13f033973f91935af97e0688574a0767e66463b))

## [0.1.4](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.3...review-surface-v0.1.4) (2026-05-12)


### Features

* support text range annotations ([#10](https://github.com/kunchenguid/review-surface/issues/10)) ([dd0ed5c](https://github.com/kunchenguid/review-surface/commit/dd0ed5c1340e945ddd33ebb66317b5e28c78f3e6))


### Bug Fixes

* **cli:** restart stale servers after upgrades ([#6](https://github.com/kunchenguid/review-surface/issues/6)) ([d473557](https://github.com/kunchenguid/review-surface/commit/d4735576a0fb3933304a4c1394195b512d60ccda))

## [0.1.3](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.2...review-surface-v0.1.3) (2026-05-12)


### Bug Fixes

* metadata ([0ac6980](https://github.com/kunchenguid/review-surface/commit/0ac698092c94c0f7c91011ad58db2ddfe673a680))

## [0.1.2](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.1...review-surface-v0.1.2) (2026-05-12)


### Features

* **cli:** improve AXI home guidance ([#4](https://github.com/kunchenguid/review-surface/issues/4)) ([70b5a30](https://github.com/kunchenguid/review-surface/commit/70b5a30bd2c0cadb97068fa79da316db4a6895ec))


### Bug Fixes

* ignore changelog in prettier checks ([c18d955](https://github.com/kunchenguid/review-surface/commit/c18d955af9cf3892150fc207be783c1b0bc90a74))

## [0.1.1](https://github.com/kunchenguid/review-surface/compare/review-surface-v0.1.0...review-surface-v0.1.1) (2026-05-12)


### Features

* initial commit ([7f1fc95](https://github.com/kunchenguid/review-surface/commit/7f1fc957f9d24a5ebae38fdfe43ad3cb717929b7))


### Bug Fixes

* editor chrome refresh ([#2](https://github.com/kunchenguid/review-surface/issues/2)) ([68caaef](https://github.com/kunchenguid/review-surface/commit/68caaef46fadf767ed70bf215a5fe9bda44b3190))
