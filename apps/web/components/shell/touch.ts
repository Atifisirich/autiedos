/**
 * Phone-size tap targets (at least 44 px high below the md breakpoint) for everything inside a product screen: buttons,
 * selects, text inputs, button-like links and checkbox labels. Put it on the screen's outer element; desktop sizes are
 * unchanged. Kept here as one literal class string so Tailwind sees it (the content globs include components/).
 */
export const TOUCH_TARGETS =
  'max-md:[&_button]:min-h-[44px] max-md:[&_button]:min-w-[44px] max-md:[&_select]:min-h-[44px] max-md:[&_textarea]:min-h-[44px] max-md:[&_input[type=text]]:min-h-[44px] max-md:[&_input[type=search]]:min-h-[44px] max-md:[&_input[type=date]]:min-h-[44px] max-md:[&_input[type=number]]:min-h-[44px] max-md:[&_input[type=email]]:min-h-[44px] max-md:[&_input[type=time]]:min-h-[44px] max-md:[&_input[type=datetime-local]]:min-h-[44px] max-md:[&_input:not([type])]:min-h-[44px] max-md:[&_a.inline-flex]:min-h-[44px] max-md:[&_label.inline-flex]:min-h-[44px]';
