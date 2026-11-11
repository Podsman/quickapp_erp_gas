const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('closing a Lounge feature returns to Lounge overview before closing the workspace', () => {
    const loungeScript = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const loungeView = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    assert.equal((loungeView.match(/onclick="closeLoungeScreen\(\)"/g) || []).length, 3);
    assert.match(loungeView, /openBOMModal\(\); closeLoungeWorkspace\(\)/);

    const showScreen = loungeScript.match(
        /window\.showLoungeScreen = function \(screenName\) \{[\s\S]*?\n        \};/
    );
    const closeScreen = loungeScript.match(
        /window\.closeLoungeScreen = function \(\) \{[\s\S]*?\n        \};/
    );
    const closeWorkspace = loungeScript.match(
        /window\.closeLoungeWorkspace = function \(\) \{[\s\S]*?\n        \};/
    );
    assert.ok(showScreen, 'Lounge screen navigation should exist');
    assert.ok(closeScreen, 'Lounge screen close handler should exist');
    assert.ok(closeWorkspace, 'Lounge workspace close handler should exist');

    const elements = new Map();
    const getElementById = id => {
        if (!elements.has(id)) {
            elements.set(id, {
                style: { display: 'none' },
                classList: {
                    add() {},
                    remove() {},
                    toggle() {}
                },
                scrollTop: 0
            });
        }
        return elements.get(id);
    };
    let dashboardOpenCalls = 0;
    let recipeRenderCalls = 0;
    getElementById('loungeWorkspaceLayer').style.display = 'flex';
    const context = vm.createContext({
        document: { getElementById: getElementById },
        renderLoungeRecipes() { recipeRenderCalls += 1; },
        renderLoungeScreenTitle() {},
        openDashboardHub() { dashboardOpenCalls += 1; }
    });
    context.window = context;
    vm.runInContext("let currentLoungeScreen = 'overview';", context);
    vm.runInContext(`${showScreen[0]}\n${closeWorkspace[0]}\n${closeScreen[0]}`, context);

    context.showLoungeScreen('menu');
    context.closeLoungeScreen();

    assert.equal(getElementById('loungeScreen_overview').style.display, 'block');
    assert.equal(getElementById('loungeScreen_menu').style.display, 'none');
    assert.equal(getElementById('loungeWorkspaceLayer').style.display, 'flex');
    assert.equal(dashboardOpenCalls, 0);

    context.showLoungeScreen('recipe');
    assert.equal(getElementById('loungeQuickNavGroup').style.display, 'none');
    assert.equal(recipeRenderCalls, 1);
    context.showLoungeScreen('menu');
    assert.equal(getElementById('loungeQuickNavGroup').style.display, 'flex');

    context.closeLoungeScreen();
    assert.equal(getElementById('loungeScreen_overview').style.display, 'block');
    context.closeLoungeScreen();
    assert.equal(getElementById('loungeWorkspaceLayer').style.display, 'none');
    assert.equal(dashboardOpenCalls, 1);
});

test('Recipe category changes reset pagination and page navigation is bounded', () => {
    const loungeScript = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const filter = loungeScript.match(/function filterLoungeRecipes\(category\) \{[\s\S]*?\n        \}/);
    const goToPage = loungeScript.match(/function goToLoungeRecipePage\(page\) \{[\s\S]*?\n        \}/);
    assert.ok(filter, 'Recipe category filter should exist');
    assert.ok(goToPage, 'Recipe pagination handler should exist');

    const context = vm.createContext({
        Math,
        loungeRecipesStore: Array.from({ length: 19 }, (_, index) => ({
            category: index < 10 ? 'DRINK' : 'FOOD'
        })),
        currentLoungeRecipeCategory: 'ALL',
        currentLoungeRecipePage: 3,
        LOUNGE_RECIPE_PAGE_SIZE: 9,
        renderLoungeRecipes() {}
    });
    vm.runInContext(`${filter[0]}\n${goToPage[0]}`, context);

    context.filterLoungeRecipes('DRINK');
    assert.equal(context.currentLoungeRecipeCategory, 'DRINK');
    assert.equal(context.currentLoungeRecipePage, 1);
    context.goToLoungeRecipePage(9);
    assert.equal(context.currentLoungeRecipePage, 2);
    context.goToLoungeRecipePage(-2);
    assert.equal(context.currentLoungeRecipePage, 1);
});

test('Recipe screen exposes all three categories and translated add/detail controls', () => {
    const loungeView = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    const categories = Array.from(loungeView.matchAll(/data-recipe-category="([A-Z]+)"/g), match => match[1]);
    assert.deepEqual(categories, ['ALL', 'RETAIL', 'DRINK', 'FOOD']);
    assert.match(loungeView, /onclick="openLoungeRecipeForm\(\)"/);
    assert.match(loungeView, /id="loungeRecipeEditorModal"[\s\S]*?role="dialog" aria-modal="true"/);
    assert.match(loungeView, /id="loungeRecipeDetailModal"/);
    assert.match(loungeView, /id="loungeRecipePagination"/);

    for (const language of ['vi', 'en', 'fr']) {
        const source = fs.readFileSync(path.join(__dirname, '..', `i18n_${language}.html`), 'utf8');
        const dictionary = source.match(new RegExp(
            `<script type="application/json" id="i18n-data-${language}">([\\s\\S]*?)</script>`
        ));
        assert.ok(dictionary, `${language} recipe dictionary should exist`);
        const translations = JSON.parse(dictionary[1]);
        ['recipe_add_new', 'recipe_bom_retail', 'recipe_drink', 'recipe_food', 'recipe_auto_translate_hint']
            .forEach(key => assert.ok(translations[key], `${language} is missing ${key}`));
    }
});

test('Recipe cards paginate and the detail dialog includes only an available image', () => {
    const loungeScript = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const render = loungeScript.match(/function renderLoungeRecipes\(\) \{[\s\S]*?\n        \}/);
    const openDetail = loungeScript.match(/function openLoungeRecipeDetail\(parentCode\) \{[\s\S]*?\n        \}/);
    assert.ok(render, 'Recipe card renderer should exist');
    assert.ok(openDetail, 'Recipe detail dialog should exist');

    const elements = new Map();
    const getElementById = id => {
        if (!elements.has(id)) elements.set(id, { innerHTML: '', textContent: '', classList: { toggle() {} }, setAttribute() {} });
        return elements.get(id);
    };
    const categoryTabs = ['ALL', 'RETAIL', 'DRINK', 'FOOD'].map(category => ({
        getAttribute() { return category; },
        classList: { toggle() {} },
        setAttribute() {}
    }));
    let renderedPagination;
    const recipes = Array.from({ length: 10 }, (_, index) => ({
        parentCode: `DRINK-${index}`,
        category: 'DRINK',
        title: `Drink ${index}`,
        prepTime: '5 min',
        yield: '1 serving',
        ingredients: [],
        steps: []
    }));
    const context = vm.createContext({
        document: {
            getElementById,
            querySelectorAll() { return categoryTabs; }
        },
        window: { applyLoungeI18n() {} },
        loungeRecipesStore: recipes,
        currentLoungeRecipeCategory: 'DRINK',
        currentLoungeRecipePage: 1,
        LOUNGE_RECIPE_PAGE_SIZE: 9,
        getLoungeRecipeText(recipe, field) { return recipe[field] || ''; },
        getLoungeRecipeIngredientName(_recipe, ingredient) { return ingredient.materialName || ingredient.materialSku; },
        getLoungeRecipeCategoryLabel(category) { return category; },
        escapeLoungeRecipeHtml(value) { return String(value == null ? '' : value); },
        encodeLoungeRecipeArgument(value) { return encodeURIComponent(value); },
        loungeRecipeText(_key, fallback) { return fallback; },
        renderLoungeRecipePagination(totalPages, totalRecipes) { renderedPagination = { totalPages, totalRecipes }; },
        updateLoungeRecipeBadge() {}
    });
    vm.runInContext(render[0], context);
    context.renderLoungeRecipes();
    assert.equal((getElementById('loungeRecipeGrid').innerHTML.match(/loungeRecipeCard_/g) || []).length, 9);
    assert.deepEqual(renderedPagination, { totalPages: 2, totalRecipes: 10 });
    context.currentLoungeRecipePage = 2;
    context.renderLoungeRecipes();
    assert.equal((getElementById('loungeRecipeGrid').innerHTML.match(/loungeRecipeCard_/g) || []).length, 1);

    const content = { innerHTML: '' };
    const modal = { classList: { remove() {}, add() {} } };
    const detailContext = vm.createContext({
        document: { activeElement: {}, getElementById(id) { return id === 'loungeRecipeDetailModal' ? modal : content; } },
        window: { applyLoungeI18n() {} },
        loungeRecipesStore: [{
            parentCode: 'FOOD-1',
            category: 'FOOD',
            title: 'Bread',
            prepTime: '10 min',
            yield: '1 loaf',
            imageUrl: 'https://example.com/bread.jpg',
            ingredients: [],
            steps: []
        }],
        getLoungeRecipeTranslation() { return {}; },
        getLoungeRecipeText(recipe, field) { return recipe[field] || ''; },
        getLoungeRecipeIngredientName() { return ''; },
        getLoungeRecipeCategoryLabel(category) { return category; },
        loungeRecipeText(_key, fallback) { return fallback; },
        escapeLoungeRecipeHtml(value) { return String(value == null ? '' : value); },
        encodeLoungeRecipeArgument(value) { return encodeURIComponent(value); },
        focusLoungeRecipeDialog() {}
    });
    vm.runInContext(openDetail[0], detailContext);
    detailContext.openLoungeRecipeDetail('FOOD-1');
    assert.match(content.innerHTML, /src="https:\/\/example\.com\/bread\.jpg"/);
    detailContext.loungeRecipesStore[0].imageUrl = '';
    detailContext.openLoungeRecipeDetail('FOOD-1');
    assert.doesNotMatch(content.innerHTML, /<img /);
});
